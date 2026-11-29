declare module '*?worker&inline' {
  const WorkerConstructor: { new (): Worker }
  export default WorkerConstructor
}

declare module 'virtual:stl-runtime' {
  export const loadStlRuntime: typeof import('./runtime').loadStlRuntime
}
