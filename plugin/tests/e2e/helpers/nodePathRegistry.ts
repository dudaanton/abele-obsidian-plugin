/** Remove registrations created by the node path fixture, including an interrupted registration. */
export function nodePathRegistryCleanup(ids: string[]): string {
  return `(()=>{const nodes=window.__abeleTest.NodeService.getInstance();const ids=new Set(${JSON.stringify(ids)});for(const node of [...nodes.nodes.value])if(ids.has(node.id)||node.label==='Sample node')nodes.remove(node.id);if(nodes.nodes.value.some(node=>ids.has(node.id)||node.label==='Sample node'))throw Error('Node path fixture registrations remain');return 'fixture registrations removed'})()`
}
