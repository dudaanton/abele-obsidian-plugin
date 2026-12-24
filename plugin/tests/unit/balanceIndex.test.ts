/**
 * Balances per account, as the finance sidebar and the account header read them.
 *
 * Built from a fake vault of account and transaction notes, so the index resolves links and
 * reads frontmatter exactly as it does in the app.
 */
import { describe, it, expect, afterEach, vi } from 'vitest'
import { TFile, TFolder } from 'obsidian'
import dayjs from 'dayjs'
import { AccountsList } from '@/entities/AccountsList'
import { TransactionsList } from '@/entities/TransactionsList'
import { BalanceIndex } from '@/entities/BalanceIndex'
import { GlobalStore } from '@/stores/GlobalStore'
import type { FakeApp, FakeFileSpec } from '../helpers/fakeVault'
import { useVault } from '../helpers/testEnv'

const account = (name: string, accountType: string, currency?: string): FakeFileSpec => ({
  path: `Accounts/${name}.md`,
  frontmatter: { type: 'account', accountType, ...(currency ? { currency } : {}) },
})

let n = 0
const tx = (fm: Record<string, unknown>): FakeFileSpec => ({
  path: `Transactions/tx ${++n}.md`,
  frontmatter: { type: 'transaction', date: '2026-09-01', ...fm },
})

let lists: { tl: TransactionsList; al: AccountsList; bi: BalanceIndex } | null = null

function build(specs: FakeFileSpec[]) {
  useVault(specs)
  const al = new AccountsList()
  const tl = new TransactionsList()
  const bi = new BalanceIndex(tl, al)
  lists = { tl, al, bi }
  return bi
}

afterEach(() => {
  lists?.bi.cleanup()
  lists?.tl.cleanup()
  lists?.al.cleanup()
  lists = null
})

const at = dayjs('2026-09-30')

describe('BalanceIndex — transfers between wallets in different currencies', () => {
  const wallets = [account('Euro card', 'asset', 'EUR'), account('Dollar card', 'asset', 'USD')]

  it('credits the receiving wallet with the foreign amount', () => {
    const bi = build([
      ...wallets,
      tx({
        from: '[[Euro card]]',
        to: '[[Dollar card]]',
        amount: 100,
        currency: 'EUR',
        foreignAmount: 110,
        foreignCurrency: 'USD',
      }),
    ])

    expect(bi.getBalanceAtDate('Accounts/Euro card.md', at)).toBe(-100)
    expect(bi.getBalanceAtDate('Accounts/Dollar card.md', at)).toBe(110)
  })

  it('counts the receiving wallet as 0, not the sum in the other currency, when no foreign amount is given', () => {
    const bi = build([
      ...wallets,
      tx({
        from: '[[Euro card]]',
        to: '[[Dollar card]]',
        amount: 100,
        currency: 'EUR',
        foreignCurrency: 'USD',
      }),
    ])

    expect(bi.getBalanceAtDate('Accounts/Euro card.md', at)).toBe(-100)
    expect(bi.getBalanceAtDate('Accounts/Dollar card.md', at)).toBe(0)
  })

  it('does the same when the note carries no foreign currency at all', () => {
    const bi = build([
      ...wallets,
      tx({ from: '[[Euro card]]', to: '[[Dollar card]]', amount: 100, currency: 'EUR' }),
    ])

    expect(bi.getBalanceAtDate('Accounts/Euro card.md', at)).toBe(-100)
    expect(bi.getBalanceAtDate('Accounts/Dollar card.md', at)).toBe(0)
  })

  it('zeroes whichever side is not in the transaction currency', () => {
    const bi = build([
      ...wallets,
      tx({ from: '[[Euro card]]', to: '[[Dollar card]]', amount: 50, currency: 'USD' }),
    ])

    expect(bi.getBalanceAtDate('Accounts/Euro card.md', at)).toBe(0)
    expect(bi.getBalanceAtDate('Accounts/Dollar card.md', at)).toBe(50)
  })

  it('leaves same-currency transfers and expenses alone', () => {
    const bi = build([
      ...wallets,
      account('Euro cash', 'asset', 'EUR'),
      account('Food', 'expense'),
      tx({ from: '[[Euro card]]', to: '[[Euro cash]]', amount: 30, currency: 'EUR' }),
      tx({ from: '[[Dollar card]]', to: '[[Food]]', amount: 7, currency: 'USD' }),
    ])

    expect(bi.getBalanceAtDate('Accounts/Euro card.md', at)).toBe(-30)
    expect(bi.getBalanceAtDate('Accounts/Euro cash.md', at)).toBe(30)
    expect(bi.getBalanceAtDate('Accounts/Dollar card.md', at)).toBe(-7)
  })
})

describe('BalanceIndex — two wallets of the same name', () => {
  it('counts a transaction to the wallet beside it, the one Obsidian opens from its link', () => {
    const bi = build([
      {
        path: 'Home/Wallet.md',
        frontmatter: { type: 'account', accountType: 'asset', currency: 'EUR' },
      },
      {
        path: 'Work/Wallet.md',
        frontmatter: { type: 'account', accountType: 'asset', currency: 'EUR' },
      },
      {
        path: 'Home/Lunch.md',
        frontmatter: { type: 'transaction', date: '2026-09-01', from: '[[Wallet]]', amount: 30 },
      },
      {
        path: 'Work/Taxi.md',
        frontmatter: { type: 'transaction', date: '2026-09-01', from: '[[Wallet]]', amount: 12 },
      },
    ])

    expect(bi.getBalanceAtDate('Home/Wallet.md', at)).toBe(-30)
    expect(bi.getBalanceAtDate('Work/Wallet.md', at)).toBe(-12)
  })
})

describe('BalanceIndex — files moved elsewhere in the vault', () => {
  it('looks through the tracked notes for a moved folder only', () => {
    build([account('Cash', 'asset', 'EUR'), tx({ from: '[[Cash]]', amount: 1, currency: 'EUR' })])
    const { app } = GlobalStore.getInstance() as unknown as { app: FakeApp }
    const { transactions } = lists!.tl
    const { accounts } = lists!.al
    const looked = [vi.spyOn(transactions, 'keys'), vi.spyOn(accounts, 'keys')]
    const note = Object.assign(new TFile(), { path: 'Archive/plain.md' })
    app.emit('vault', 'rename', note, 'Notes/plain.md')
    for (const keys of looked) expect(keys).not.toHaveBeenCalled()

    // Its transactions take their new paths when the metadata settles, and the sums follow then.
    const rebuild = vi.spyOn(
      lists!.bi as unknown as { debouncedRebuild(): void },
      'debouncedRebuild'
    )
    app.emit('metadataCache', 'resolved')
    rebuild.mockClear()
    app.emit('vault', 'rename', note, 'Notes/plain.md')
    app.emit('metadataCache', 'resolved')
    expect(rebuild).not.toHaveBeenCalled()
    app.emit('vault', 'rename', Object.assign(new TFolder(), { path: 'Money' }), 'Transactions')
    app.emit('metadataCache', 'resolved')
    expect(rebuild).toHaveBeenCalledOnce()
  })
})
