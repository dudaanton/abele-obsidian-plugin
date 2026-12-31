import type { MenuItem as MockMenuItem } from '../mocks/obsidian'

// Vitest supplies these inspection fields on its Obsidian menu mock.
declare module 'obsidian' {
  interface Menu {
    items: MenuItem[]
  }

  interface MenuItem {
    checked: MockMenuItem['checked']
    handler: MockMenuItem['handler']
    icon: MockMenuItem['icon']
    isLabel: MockMenuItem['isLabel']
    section: MockMenuItem['section']
    warning: MockMenuItem['warning']
    title: MockMenuItem['title']
  }
}
