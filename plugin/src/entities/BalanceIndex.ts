import { addMoney } from '@/helpers/moneySum'
import { isCategoryType } from '@/finance/accountTypes'
import { DATE_FORMAT } from '@/constants/dates'
import { wikilinkToPath } from '@/helpers/pathsHelpers'
import { GlobalStore } from '@/stores/GlobalStore'
import dayjs from '@/helpers/dateLibrary'
import { debounce, type Debouncer, EventRef, normalizePath, TFile, TFolder } from 'obsidian'
import { ref, toRaw } from 'vue'
import { AccountsList } from './AccountsList'
import { Transaction } from './Transaction'
import { TransactionsList } from './TransactionsList'
import { walletAmount } from './walletAmount'

interface BalanceEntry {
  date: string // YYYY-MM-DD
  amount: number // signed: positive = inflow, negative = outflow
  transactionPath: string
}

export class BalanceIndex {
  private transactionsList: TransactionsList
  private accountsList: AccountsList

  private accountEntries: Map<string, BalanceEntry[]> = new Map()
  private prefixSums: Map<string, number[]> = new Map()

  // Cache resolved wikilink → path to avoid repeated lookups
  private resolvedPaths: Map<string, string | null> = new Map()

  public readonly version = ref(0)

  private eventRefs: EventRef[] = []
  private stopLists: (() => void)[] = []
  private debouncedRebuild: Debouncer<[], void>

  constructor(transactionsList: TransactionsList, accountsList: AccountsList) {
    this.transactionsList = transactionsList
    this.accountsList = accountsList
    this.debouncedRebuild = debounce(() => this.rebuild(), 300)

    this.startWatching()
    this.rebuild()
  }

  /**
   * The account a transaction's link points at, found the way Obsidian opens the link: from the
   * transaction's own note, so of two accounts with one name the one beside it wins — the same
   * one the wallet's balance beside the link is read from.
   */
  private resolveAccountPath(wikilink: string, sourcePath: string): string | null {
    if (!wikilink) return null

    // Obsidian resolves a link by the folder it is written in; the cache is keyed the same way.
    const folder = sourcePath.includes('/') ? sourcePath.slice(0, sourcePath.lastIndexOf('/')) : ''
    const key = `${folder}\u0000${wikilink}`
    const cached = this.resolvedPaths.get(key)
    if (cached !== undefined) return cached

    const { app } = GlobalStore.getInstance()
    const linkPath = wikilinkToPath(wikilink)
    const file = app.metadataCache.getFirstLinkpathDest(linkPath, sourcePath)
    const resolved = file ? normalizePath(file.path) : null
    this.resolvedPaths.set(key, resolved)
    return resolved
  }

  /**
   * The currency an account holds money in, or null when it holds none of its own.
   * Only asset and liability accounts have one: expense, revenue and mixed accounts are categories,
   * which is why they are keyed per currency instead.
   */
  private walletCurrency(accountPath: string | null): string | null {
    if (!accountPath) return null
    const account = this.accountsList.accounts.get(accountPath)
    if (!account?.currency) return null
    return account.accountType === 'asset' || account.accountType === 'liability'
      ? account.currency
      : null
  }

  private getAmountForAccount(
    transaction: Transaction,
    accountPath: string,
    otherPath: string | null,
    role: 'from' | 'to'
  ): number {
    return walletAmount(
      transaction,
      this.walletCurrency(accountPath),
      this.walletCurrency(otherPath),
      role
    )
  }

  rebuild(): void {
    this.accountEntries.clear()
    this.prefixSums.clear()
    this.resolvedPaths.clear()

    for (const transaction of this.transactionsList.transactions.values()) {
      const raw = toRaw(transaction)
      if (!raw.loaded || !raw.date || raw.amount == null) continue

      this.addTransactionEntries(raw)
    }

    for (const path of this.accountEntries.keys()) {
      this.sortAndComputePrefixSums(path)
    }

    this.version.value++
  }

  private isCategory(accountPath: string): boolean {
    const account = this.accountsList.accounts.get(accountPath)
    const t = account?.accountType
    return isCategoryType(t)
  }

  private getEntryKey(accountPath: string, currency?: string): string {
    if (currency && this.isCategory(accountPath)) {
      return `${accountPath}|${currency}`
    }
    return accountPath
  }

  private addTransactionEntries(transaction: Transaction): void {
    const dateStr = transaction.date.format(DATE_FORMAT)
    const currency = transaction.currency || ''
    // A getter that looks the file up in the vault; once per transaction is enough.
    const transactionPath = transaction.transactionPath
    const fromPath = transaction.from
      ? this.resolveAccountPath(transaction.from, transactionPath)
      : null
    const toPath = transaction.to ? this.resolveAccountPath(transaction.to, transactionPath) : null

    if (transaction.from) {
      if (fromPath) {
        const startDate = this.getStartingBalanceDate(fromPath)
        if (!startDate || dateStr >= startDate) {
          const key = this.getEntryKey(fromPath, currency)
          this.addEntry(key, {
            date: dateStr,
            amount: this.getAmountForAccount(transaction, fromPath, toPath, 'from'),
            transactionPath,
          })
        }
      }
    }

    if (transaction.to) {
      if (toPath) {
        const startDate = this.getStartingBalanceDate(toPath)
        if (!startDate || dateStr >= startDate) {
          const key = this.getEntryKey(toPath, currency)
          this.addEntry(key, {
            date: dateStr,
            amount: this.getAmountForAccount(transaction, toPath, fromPath, 'to'),
            transactionPath,
          })
        }
      }
    }
  }

  private addEntry(key: string, entry: BalanceEntry): void {
    if (!this.accountEntries.has(key)) {
      this.accountEntries.set(key, [])
    }
    this.accountEntries.get(key).push(entry)
  }

  private sortAndComputePrefixSums(accountPath: string): void {
    const entries = this.accountEntries.get(accountPath)
    if (!entries || entries.length === 0) {
      this.prefixSums.set(accountPath, [])
      return
    }

    entries.sort((a, b) => {
      const dateCompare = a.date.localeCompare(b.date)
      if (dateCompare !== 0) return dateCompare
      return a.transactionPath.localeCompare(b.transactionPath)
    })

    const sums: number[] = new Array(entries.length)
    sums[0] = entries[0].amount
    for (let i = 1; i < entries.length; i++) {
      sums[i] = addMoney(sums[i - 1], entries[i].amount)
    }

    this.prefixSums.set(accountPath, sums)
  }

  private getStartingBalance(accountPath: string): number {
    const account = this.accountsList.accounts.get(accountPath)
    return account?.startingBalance ?? 0
  }

  private getStartingBalanceDate(accountPath: string): string | null {
    const account = this.accountsList.accounts.get(accountPath)
    return account?.startingBalanceDate?.format(DATE_FORMAT) ?? null
  }

  private findIndexAtDate(entries: BalanceEntry[], dateStr: string): number {
    let lo = 0
    let hi = entries.length - 1
    let result = -1

    while (lo <= hi) {
      const mid = (lo + hi) >> 1
      if (entries[mid].date <= dateStr) {
        result = mid
        lo = mid + 1
      } else {
        hi = mid - 1
      }
    }

    return result
  }

  getBalanceAtDate(accountPath: string, date: dayjs.Dayjs): number {
    const dateStr = date.format(DATE_FORMAT)
    const startingBalance = this.getStartingBalance(accountPath)
    const startingDateStr = this.getStartingBalanceDate(accountPath)

    if (startingDateStr && dateStr < startingDateStr) {
      return 0
    }

    const entries = this.accountEntries.get(accountPath)
    const sums = this.prefixSums.get(accountPath)

    if (!entries || !sums || entries.length === 0) {
      return startingBalance
    }

    const index = this.findIndexAtDate(entries, dateStr)

    if (index < 0) {
      return startingBalance
    }

    return addMoney(startingBalance, sums[index])
  }

  getBalanceSeries(
    accountPath: string,
    startDate: dayjs.Dayjs,
    endDate: dayjs.Dayjs
  ): Array<{ date: string; balance: number }> {
    const result: Array<{ date: string; balance: number }> = []
    let current = startDate

    while (current.isBefore(endDate) || current.isSame(endDate, 'day')) {
      result.push({
        date: current.format(DATE_FORMAT),
        balance: this.getBalanceAtDate(accountPath, current),
      })
      current = current.add(1, 'day')
    }

    return result
  }

  getCurrenciesForAccount(accountPath: string): string[] {
    const prefix = `${accountPath}|`
    const currencies: string[] = []
    for (const key of this.accountEntries.keys()) {
      if (key.startsWith(prefix)) {
        currencies.push(key.slice(prefix.length))
      }
    }
    return currencies.sort()
  }

  private getBalanceAtKey(key: string, date: dayjs.Dayjs, startingBalance = 0): number {
    const dateStr = date.format(DATE_FORMAT)
    const entries = this.accountEntries.get(key)
    const sums = this.prefixSums.get(key)

    if (!entries || !sums || entries.length === 0) {
      return startingBalance
    }

    const index = this.findIndexAtDate(entries, dateStr)
    if (index < 0) {
      return startingBalance
    }

    return addMoney(startingBalance, sums[index])
  }

  getBalanceAtDateByCurrency(accountPath: string, date: dayjs.Dayjs, currency: string): number {
    const key = `${accountPath}|${currency}`
    return this.getBalanceAtKey(key, date)
  }

  getBalanceSeriesByCurrency(
    accountPath: string,
    startDate: dayjs.Dayjs,
    endDate: dayjs.Dayjs,
    currency: string
  ): Array<{ date: string; balance: number }> {
    const key = `${accountPath}|${currency}`
    const result: Array<{ date: string; balance: number }> = []
    let current = startDate

    while (current.isBefore(endDate) || current.isSame(endDate, 'day')) {
      result.push({
        date: current.format(DATE_FORMAT),
        balance: this.getBalanceAtKey(key, current),
      })
      current = current.add(1, 'day')
    }

    return result
  }

  getNetWorthAtDateByCurrency(date: dayjs.Dayjs, currency: string): number {
    let netWorth = 0

    for (const [path, account] of this.accountsList.accounts) {
      if (account.currency !== currency) continue
      if (account.excludeFromTotal) continue
      if (account.accountType === 'asset' || account.accountType === 'liability') {
        netWorth = addMoney(netWorth, this.getBalanceAtDate(path, date))
      }
    }

    return netWorth
  }

  getTotalForPeriod(params: {
    startDate: dayjs.Dayjs
    endDate: dayjs.Dayjs
    accountPath?: string
    categoryPath?: string
    direction?: 'from' | 'to'
  }): number {
    const startStr = params.startDate.format(DATE_FORMAT)
    const endStr = params.endDate.format(DATE_FORMAT)
    let total = 0

    for (const transaction of this.transactionsList.transactions.values()) {
      const raw = toRaw(transaction)
      if (!raw.loaded || !raw.date || raw.amount == null) continue

      const dateStr = raw.date.format(DATE_FORMAT)
      if (dateStr < startStr || dateStr > endStr) continue

      if (params.categoryPath && raw.category) {
        const catPath = this.resolveAccountPath(raw.category, raw.transactionPath)
        if (catPath !== params.categoryPath) continue
      } else if (params.categoryPath) {
        continue
      }

      if (params.accountPath) {
        const source = raw.transactionPath
        const fromPath = raw.from ? this.resolveAccountPath(raw.from, source) : null
        const toPath = raw.to ? this.resolveAccountPath(raw.to, source) : null

        if (params.direction === 'from' && fromPath === params.accountPath) {
          total = addMoney(total, raw.amount)
        } else if (params.direction === 'to' && toPath === params.accountPath) {
          total = addMoney(total, raw.amount)
        } else if (!params.direction) {
          if (fromPath === params.accountPath) total = addMoney(total, -raw.amount)
          if (toPath === params.accountPath) total = addMoney(total, raw.amount)
        }
      } else {
        total = addMoney(total, raw.amount)
      }
    }

    return total
  }

  private startWatching(): void {
    const { app } = GlobalStore.getInstance()

    // Rebuild once when metadataCache finishes initial resolve, and once it settles after a move:
    // the lists take a moved note's new path only then.
    let awaitingResolve = true
    this.eventRefs.push(
      app.metadataCache.on('resolved', () => {
        if (awaitingResolve) {
          awaitingResolve = false
          this.debouncedRebuild()
        }
      })
    )

    // A short link to a moved account still reads the same, so no 'changed' follows the rename
    this.eventRefs.push(
      app.vault.on('rename', (file, oldPath) => {
        const path = normalizePath(oldPath)
        // Only a folder has notes under it: a moved file is not compared with every one tracked.
        const moved = (tracked: Map<string, unknown>) =>
          tracked.has(path) ||
          (file instanceof TFolder && [...tracked.keys()].some((key) => key.startsWith(`${path}/`)))
        if (moved(this.transactionsList.transactions) || moved(this.accountsList.accounts)) {
          awaitingResolve = true
        }
      })
    )

    // Rebuild when individual files change
    this.eventRefs.push(
      app.metadataCache.on('changed', (file: TFile) => {
        const fm = app.metadataCache.getFileCache(file)?.frontmatter
        const path = normalizePath(file.path)
        if (
          fm?.type === 'transaction' ||
          fm?.type === 'account' ||
          this.transactionsList.transactions.has(path) ||
          this.accountsList.accounts.has(path)
        ) {
          this.debouncedRebuild()
        }
      })
    )

    // The events above only say a note changed; the entries read it later, each on its own
    // timer, and new ones join a list when indexing ends. The sums follow what was really read.
    this.stopLists = [this.transactionsList, this.accountsList].map((list) =>
      list.onChange(() => this.debouncedRebuild())
    )

    // Rebuild when tracked transaction or account files are deleted
    this.eventRefs.push(
      app.vault.on('delete', (file) => {
        if (!(file instanceof TFile)) return
        const path = normalizePath(file.path)
        if (this.transactionsList.transactions.has(path) || this.accountsList.accounts.has(path)) {
          this.debouncedRebuild()
        }
      })
    )
  }

  cleanup(): void {
    this.debouncedRebuild.cancel()
    const { app } = GlobalStore.getInstance()

    this.eventRefs.forEach((ref) => {
      const rawRef = toRaw(ref)
      app.vault.offref(rawRef)
      app.metadataCache.offref(rawRef)
    })
    this.eventRefs = []
    for (const stop of this.stopLists) stop()
    this.stopLists = []

    this.accountEntries.clear()
    this.prefixSums.clear()
    this.resolvedPaths.clear()
  }
}
