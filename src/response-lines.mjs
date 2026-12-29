export async function* lines(response) {
  let buffer = ''
  for await (const chunk of response.body.pipeThrough(new TextDecoderStream())) {
    buffer += chunk
    const rows = buffer.split('\n')
    buffer = rows.pop()
    for (const row of rows) if (row.trim()) yield JSON.parse(row)
    if (buffer.length > 1048576) throw new Error('模型输出过长')
  }
  if (buffer.trim()) yield JSON.parse(buffer)
}
