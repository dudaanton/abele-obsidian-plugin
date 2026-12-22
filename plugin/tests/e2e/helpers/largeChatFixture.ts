export const largeChatFixture = String.raw`
      const canvas = document.createElement('canvas')
      canvas.width = canvas.height = 4608
      const ctx = canvas.getContext('2d')
      const row = ctx.createImageData(canvas.width, 1)
      const noise = new Uint8Array(row.data.length)
      for (let y = 0; y < canvas.height; y++) {
        crypto.getRandomValues(noise)
        row.data.set(noise)
        for (let x = 3; x < row.data.length; x += 4) row.data[x] = 255
        ctx.putImageData(row, 0, y)
      }
      const photo = await new Promise((resolve) => canvas.toBlob(resolve, 'image/png'))
      const photoPath = root + '/photo.png'
      await app.vault.createBinary(photoPath, await photo.arrayBuffer())
      const previewPath = root + '/preview.png'
      canvas.width = canvas.height = 256
      ctx.fillRect(0, 0, 256, 256)
      const preview = await new Promise((resolve) => canvas.toBlob(resolve, 'image/png'))
      await app.vault.createBinary(previewPath, await preview.arrayBuffer())
      canvas.width = canvas.height = 0
      canvas.width = 320
      canvas.height = 256
      const pixels = ctx.createImageData(320, 256)
      const png = []
      for (let shot = 0; shot < 120; shot++) {
        for (let start = 0; start < pixels.data.length; start += 32768)
          crypto.getRandomValues(pixels.data.subarray(start, start + 32768))
        for (let x = 3; x < pixels.data.length; x += 4) pixels.data[x] = 255
        ctx.putImageData(pixels, 0, 0)
        png.push(canvas.toDataURL("image/png"))
        if (shot % 10 === 0) await wait(0)
      }
      canvas.width = canvas.height = 0
      const records = []
      let tail
      const append = (role, content, extra = {}) => {
        const id = 'sample-' + records.length
        records.push({
          k: 'msg',
          id,
          parentId: tail,
          role,
          content,
          timestamp: Date.now(),
          ...extra,
        })
        tail = id
        return id
      }
      const noUsage = { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, totalTokens: 0 }
      const appendConversation = (role, text, extra) => {
        const id = append(role, text, extra)
        records.push({ k: "int", role, content: [{ type: "text", text }],
          ...(role === "assistant" ? { model: "sample", stopReason: "stop", usage: noUsage } : {}),
          timestamp: Date.now(), chatMessageId: id })
      }
      const fence = String.fromCharCode(96).repeat(3)
      const markdown = (
        '### Sample section\n\n' +
        fence +
        'ts\nconst sample = 42;\n' +
        fence +
        '\n\n'
      ).repeat(24)
      const output = "Sample build passed: package sample at 100 percent. ".repeat(120)
      const diff = { old: "export const example = 41;\n".repeat(80), new: "export const example = 42;\n".repeat(80) }
      const expandable = []
      const freshScreenshot = png.at(-1)
      let messages = 0
      for (let compact = 0; compact < 12; compact++) {
        const summary = "Sample history boundary."
        const id = append("system", summary)
        records.push({ k: "int", role: "system", content: summary, timestamp: Date.now(), chatMessageId: id })
        for (let question = 0; question < 40; question++) {
          appendConversation("user", "Inspect the sample project.")
          for (let tool = 0; tool < 12; tool++) {
            const screenshot = tool === 0 && question % 4 === 0
            const toolName = screenshot ? "mcp_sample_take_screenshot" : tool % 2 ? "node_command_run" : "node_edit"
            const callId = "call-" + records.length
            const toolParams = toolName === "node_command_run" ? { argv: ["sample-test"] } : { path: "Sample/file.ts" }
            const result = screenshot ? "[picture, image/png, 241 KB — attached below]" :
              toolName === "node_command_run" && tool === 1 ? output : "Updated the sample."
            const id = append("tool-call", "", { toolCallId: callId, toolName, toolStatus: "approved",
              toolParams, toolResult: result, ...(tool === 2 ? { toolDiff: diff } : {}),
              ...(toolName === "node_command_run" ? { nodeCommandRun: { session_id: "sample-session", run_id: callId } } : {}) })
            const display = records.at(-1)
            const common = { k: "int", timestamp: Date.now(), chatMessageId: id }
            records.push({ ...common, role: "assistant", model: "sample", stopReason: "toolUse", usage: noUsage, content: [
              { type: "toolCall", id: callId, name: toolName, arguments: toolParams }
            ] })
            const content = [{ type: "text", text: result }]
            records.push({ ...common, role: "toolResult", toolCallId: callId, toolName, content })
            if (tool === 1) expandable.push({ display, text: content[0] })
            if (screenshot) records.push({ ...common, role: "user", content: [
              { type: "text", text: "Picture from the MCP server sample:" },
              { type: "image_url", image_url: { url: png[compact * 10 + question / 4] } }
            ] })
          }
          appendConversation("assistant", markdown)
          messages += 14
        }
        await wait(0)
      }
      append('user', 'Review the attached sample image.', { attachments: [photoPath, previewPath] })
      appendConversation('assistant', markdown)
      const path = root + '/Sample.abchat'
      const metadata = {
        v: 2,
        k: 'meta',
        type: 'abele-chat',
        title: 'Sample visible chat',
        activeLeafId: tail,
        summary: 'Sample compaction context.',
      }
      const serialize = () => [metadata, ...records].map(row => JSON.stringify(row)).join("\n") + "\n"
      const byteLength = text => new TextEncoder().encode(text).byteLength
      const remaining = 63100000 - byteLength(serialize())
      if (remaining < 0) throw Error("Fixture records exceed transcript budget: " + remaining)
      const perResult = Math.floor(remaining / (2 * expandable.length))
      for (const { display, text } of expandable) {
        const extra = " Sample command log.".repeat(Math.ceil(perResult / 20)).padEnd(perResult).slice(0, perResult)
        display.toolResult += extra
        text.text += extra
      }
      expandable.at(-1).text.text += " ".repeat(remaining - perResult * 2 * expandable.length)
      const file = await app.vault.create(path, serialize())
      const transcriptBytes = file.stat.size
      const screenshots = png.length
      png.length = 0
      expandable.length = 0
      records.length = 0
`
