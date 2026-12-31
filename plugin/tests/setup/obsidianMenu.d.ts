import type { MenuItem as MockMenuItem } from '../mocks/obsidian'

// Vitest supplies these inspection fields on its Obsidian menu mock.
declare module 'obsidian' {
  interface Menu {
    items: MenuItem[]
  }

  interface MenuItem {
    checked: MockMenuItem['checked']
    handler: MockMenuItem['handler']
    title: MockMenuItem['title']
  }
}
