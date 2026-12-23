import { createServer } from 'node:http'
import type { AddressInfo } from 'node:net'
import { createHash } from 'node:crypto'
import { expect, it } from 'vitest'
import { evalLong } from './helpers/obsidianCli'
import { exposeToPhone } from './helpers/phone'
import { rebindFixtureListener } from './helpers/fixtureRebind'
import { rendererMemory } from './helpers/rendererMemory'
import { SCRIPT_FIXTURE } from './helpers/scriptFixture'
import { onPhone, targets } from './helpers/target'

targets('desktop', 'phone')

const MiB = 1024 ** 2
const sizes = onPhone() ? [1] : [64, 300]
it('uploads to a slow receiver with bounded memory', async () => {
  let posts = 0
  let expectedSize = 0
  const server = createServer(async (req, res) => {
    res.setHeader('Access-Control-Allow-Origin', '*')
    res.setHeader('Access-Control-Allow-Methods', 'POST, OPTIONS')
    res.setHeader('Access-Control-Allow-Headers', 'Content-Type')
    res.setHeader('Access-Control-Allow-Private-Network', 'true')
    if (req.method === 'OPTIONS') return res.writeHead(204).end()
    if (req.url !== '/upload') return res.writeHead(404).end()
    posts++
    const hash = createHash('sha256')
    let header = Buffer.alloc(0)
    let remaining = expectedSize
    let readingHeaders = true
    try {
      for await (const chunk of req) {
        let data: Buffer = chunk
        if (readingHeaders) {
          header = Buffer.concat([header, data])
          const split = header.indexOf('\r\n\r\n')
          if (split < 0) {
            if (header.length > 8192) throw new Error('Missing multipart header')
            continue
          }
          data = header.subarray(split + 4)
          readingHeaders = false
        }
        const count = Math.min(data.length, remaining)
        hash.update(data.subarray(0, count))
        remaining -= count
        await new Promise((resolve) => setTimeout(resolve, 2))
      }
      res.end(remaining ? 'truncated' : hash.digest('hex'))
    } catch {
      res.destroy()
    }
  })
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve))
  let port = (server.address() as AddressInfo).port
  let unexpose: (() => Promise<void>) | undefined
  const growth: number[] = []
  try {
    if (onPhone()) {
      const excluded = new Set([port])
      unexpose = await exposeToPhone(port, 20000, true, async () => {
        port = await rebindFixtureListener(server, excluded)
        return port
      })
    }
    for (const size of sizes) {
      expectedSize = size * MiB
      const source = `// @name Sample file upload
        const path='SampleUploadFixture/sample.bin';
        const digest=${onPhone() ? "''" : "await hashFile(path,'SHA-256')"};
        const result=await fetch('http://127.0.0.1:${port}/upload',{
          method:'POST',multipart:{files:[{field:'files',path}]}
        });
        return JSON.stringify({status:result.status,received:result.text,digest});`
      const metrics = JSON.parse(
        await evalLong(
          `(async()=>{
        ${SCRIPT_FIXTURE}
        const snapshot=await saveScriptFixture();
        const folder='SampleUploadFixture',path=folder+'/sample.js';
        let directory,file,script,timer;
        try{
          directory=await app.vault.createFolder(folder);
          const block=new Uint8Array(1048576);
          block.set([0,255,13,10]);
          file=await app.vault.createBinary(folder+'/sample.bin',block.buffer);
          for(let index=1;index<${size};index++)await app.vault.appendBinary(file,block.buffer);
          const source=${JSON.stringify(source)};
          script=await app.vault.create(path,source);
          await enableScriptFixture(folder);
          await approveScriptFixture(path,source);
          const sample=()=>${onPhone()}?{rss:0,arrayBuffers:0}:(${rendererMemory.toString()})(window.require);
          const baseline=sample();
          let peak=baseline.rss,buffers=baseline.arrayBuffers;
          const measure=()=>{const current=sample();peak=Math.max(peak,current.rss);buffers=Math.max(buffers,current.arrayBuffers)};
          timer=setInterval(measure,50);
          const started=performance.now();
          const service=window.__abeleTest.ScriptService.getInstance();
          const output=${size === 64}
            ? await service.execute(path,{}, {source:'command', signal:evalSignal})
            : (await service.executeForAgent(path,{},evalSignal)).output;
          measure();
          return JSON.stringify({elapsed:performance.now()-started,peak,delta:peak-baseline.rss,
            bufferGrowth:buffers-baseline.arrayBuffers,...JSON.parse(output)});
        }finally{
          clearInterval(timer);
          try{
            if(script)await app.vault.delete(script);
            if(file)await app.vault.delete(file);
            if(directory&&!directory.children.length)await app.vault.delete(directory,true);
          }finally{await restoreScriptFixture(snapshot)}
        }
      })()`,
          360000
        )
      )
      const expected = createHash('sha256')
      const block = Buffer.alloc(MiB)
      block.set([0, 255, 13, 10])
      for (let index = 0; index < size; index++) expected.update(block)
      const digest = expected.digest('hex')
      expect(metrics.status).toBe(200)
      expect(metrics.received).toBe(digest)
      if (!onPhone()) {
        expect(metrics.digest).toBe(digest)
        expect(metrics.bufferGrowth).toBeLessThan(48 * MiB)
        growth.push(metrics.delta)
      }
      console.info('Multipart upload measurements', {
        sizeMiB: size,
        elapsedMs: metrics.elapsed,
        peakRss: metrics.peak,
        rssGrowth: metrics.delta,
        bufferGrowth: metrics.bufferGrowth,
      })
    }
    expect(posts).toBe(sizes.length)
    if (!onPhone()) expect(growth[1]).toBeLessThan(growth[0] + 96 * MiB)
  } finally {
    try {
      await unexpose?.()
    } finally {
      server.closeAllConnections()
      await new Promise<void>((resolve) => server.close(() => resolve()))
    }
  }
}, 800000)
