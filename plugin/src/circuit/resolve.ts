import { fixedPins, type Circuit, type Diagnostic, type Span } from './types'
import type { Endpoint, Statement } from './parser'

export function resolve(model: Circuit, statements: Statement[], diagnostics: Diagnostic[]): void {
  function report(
    span: Span,
    code: string,
    message: string,
    severity: Diagnostic['severity'] = 'error'
  ): void {
    diagnostics.push({
      line: span.line,
      column: span.column,
      endColumn: span.endColumn,
      code,
      message,
      severity,
    })
  }

  function alias(name: string, first: Span, next: Span): boolean {
    if ((first.written ?? name) === (next.written ?? name)) return false
    report(
      next,
      'ambiguous-name',
      `Names on line ${first.line} and line ${next.line} look the same. Use one spelling or distinct labels.`
    )
    return true
  }

  const refs = new Map<string, number>()
  const pinIds = model.components.map(() => new Map<string, number>())
  const pinNamesByCase = model.components.map(() => new Map<string, string>())
  function addPin(component: number, name: string, span: Span): number {
    const id = model.pins.length
    model.pins.push({ component, name, span, nc: false })
    model.components[component].pins.push(id)
    pinIds[component].set(name, id)
    const matching = pinNamesByCase[component]
    const lowercase = name.toLowerCase()
    if (!matching.has(lowercase)) matching.set(lowercase, name)
    return id
  }

  for (const [id, component] of model.components.entries()) {
    const existing = refs.get(component.ref)
    if (existing !== undefined) {
      if (alias(component.ref, model.components[existing].span, component.span)) continue
      report(
        component.span,
        'duplicate-reference',
        component.ref + ' is already declared on line ' + model.components[existing].span.line + '.'
      )
      continue
    }
    refs.set(component.ref, id)
    if (component.kind !== 'block' && component.kind !== 'connector') {
      for (const name of fixedPins[component.kind])
        addPin(id, name, { ...component.span, written: undefined })
    }
  }

  function pinFor(endpoint: Endpoint): number | undefined {
    const component = refs.get(endpoint.ref)
    if (component === undefined) {
      report(
        endpoint,
        'unknown-component',
        'Declare component ' + endpoint.ref + ' before rendering.'
      )
      return
    }
    if (
      alias(endpoint.ref, model.components[component].span, {
        ...endpoint,
        written: endpoint.refWritten,
      })
    )
      return
    const pins = pinIds[component]
    const existing = pins.get(endpoint.name)
    if (existing !== undefined) {
      const pin = model.pins[existing]
      return alias(pin.name, pin.span, endpoint) ? undefined : existing
    }
    const part = model.components[component]
    if (part.kind !== 'block' && part.kind !== 'connector') {
      report(
        endpoint,
        'unknown-pin',
        part.ref + ' has no pin ' + endpoint.name + '. Use ' + fixedPins[part.kind].join(', ') + '.'
      )
      return
    }
    const similar = pinNamesByCase[component].get(endpoint.name.toLowerCase())
    if (similar !== undefined) {
      report(
        endpoint,
        'pin-case',
        endpoint.name + ' and ' + similar + ' are distinct pins that differ only by case.',
        'warning'
      )
    }
    return addPin(component, endpoint.name, endpoint)
  }

  const netIds = new Map<string, number>()
  const metadata = new Map<number, Span>()
  const memberships = new Map<number, Span>()
  const numbers = model.components.map(() => new Map<string, string>())
  for (const statement of statements) {
    if (statement.kind === 'link') {
      const id = refs.get(statement.ref.value)
      if (id === undefined)
        report(statement.ref, 'unknown-component', 'Declare this component before linking it.')
      else if (alias(statement.ref.value, model.components[id].span, statement.ref)) continue
      else if (model.components[id].link !== undefined)
        report(statement.ref, 'duplicate-link', 'Use one link per component.')
      else model.components[id].link = statement.destination.value
      continue
    }
    if (statement.kind === 'pin') {
      const id = pinFor(statement.endpoint)
      if (id === undefined) continue
      const { endpoint, side, order, number } = statement
      const pin = model.pins[id]
      const part = model.components[pin.component]
      const previous = metadata.get(id)
      if (previous) {
        report(
          endpoint,
          'duplicate-metadata',
          'Combine pin metadata with the declaration on line ' + previous.line + '.'
        )
        continue
      }
      metadata.set(id, endpoint)
      if (
        (side !== undefined || order !== undefined) &&
        part.kind !== 'block' &&
        part.kind !== 'connector'
      ) {
        report(
          endpoint,
          'fixed-position',
          part.ref + ' has fixed pin positions. Remove the side and order.'
        )
      }
      if (number !== undefined) {
        const owner = numbers[pin.component].get(number)
        if (owner !== undefined)
          report(
            endpoint,
            'duplicate-number',
            'Use a different pin number. ' + number + ' belongs to ' + owner + '.'
          )
        else numbers[pin.component].set(number, pin.name)
      }
      Object.assign(pin, { side, order, number })
      continue
    }

    let net: number | undefined
    if (statement.kind === 'net') {
      const previous = netIds.get(statement.name)
      if (previous !== undefined) {
        if (alias(statement.name, model.nets[previous].span, statement.span)) continue
        report(
          statement.span,
          'duplicate-net',
          'Put all endpoints on the declaration on line ' + model.nets[previous].span.line + '.'
        )
        continue
      }
      net = model.nets.length
      netIds.set(statement.name, net)
      model.nets.push({
        name: statement.name,
        role: statement.role,
        style: statement.style,
        span: statement.span,
        ...(statement.via ? { via: statement.via } : {}),
        pins: [],
      })
    }
    for (const endpoint of statement.endpoints) {
      const id = pinFor(endpoint)
      if (id === undefined) continue
      const pin = model.pins[id]
      const previous = memberships.get(id)
      if (previous) {
        if (pin.net === net) {
          report(endpoint, 'duplicate-endpoint', 'Remove this repeated endpoint.', 'warning')
        } else if (net === undefined || pin.nc) {
          report(
            endpoint,
            'connected-nc',
            'Choose either a net or NC. The pin is already assigned on line ' + previous.line + '.'
          )
        } else {
          report(
            endpoint,
            'multiple-nets',
            'This pin belongs to another net on line ' + previous.line + '. Use one net per pin.'
          )
        }
        continue
      }
      memberships.set(id, endpoint)
      pin.nc = net === undefined
      pin.net = net
      if (net !== undefined) model.nets[net].pins.push(id)
    }
  }

  for (const net of model.nets) {
    if (net.pins.length === 1)
      report(
        net.span,
        'single-pin-net',
        net.name + ' has one connected pin. Add another endpoint if intended.',
        'warning'
      )
  }
  for (const [id, pin] of model.pins.entries()) {
    if (pin.net === undefined && !pin.nc) {
      report(
        metadata.get(id) ?? pin.span,
        'unconnected-pin',
        model.components[pin.component].ref +
          '.' +
          pin.name +
          ' is unconnected. Add a net or mark it nc.',
        'warning'
      )
    }
  }
  for (const part of model.components) {
    if (!part.pins.length)
      report(
        part.span,
        'empty-block',
        part.ref + ' has no pins. Add a pin or an endpoint.',
        'warning'
      )
  }
}
