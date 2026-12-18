const percent = (n, d) => (d ? Math.round((100 * n) / d) + '%' : '—')
const milliseconds = (value) => (value === null ? '—' : value + ' ms')
const fraction = (n, d) => (d ? n + ' / ' + d : '—')

function reportMetrics(rows) {
  const m = measure(rows)
  const metrics = [
    [
      t('Target coverage', '目标覆盖率'),
      percent(m.found, m.shown),
      t(
        `Found ${m.found} of ${m.shown} targets. Repeat hits count only once.`,
        `实际出现 ${m.shown} 个，找到 ${m.found} 个。重复命中只算一个目标。`
      ),
    ],
    [
      t('First hit', '首次命中耗时'),
      milliseconds(m.firstMs),
      t(
        'Median time from appearance to the first hit, including pointer movement.',
        '从目标出现到首次点中的中位时间，包含识别、决策和鼠标移动。'
      ),
    ],
    [
      t('Click accuracy', '点击准确率'),
      percent(m.hits, m.hits + m.misses),
      t(
        `${m.hits} hits, ${m.wrongObject} wrong objects and ${m.empty} clicks on empty space.`,
        `有效命中 ${m.hits} 次，点错物品 ${m.wrongObject} 次，点空 ${m.empty} 次。`
      ),
    ],
    [
      t('Three-hit completion', '三次命中完成率'),
      percent(m.full, m.found),
      t(
        `Hit ${m.full} of ${m.found} found targets three times. Median repeat interval ${milliseconds(m.intervalMs)}.`,
        `找到的 ${m.found} 个目标中，${m.full} 个点满三次。重复点击间隔中位数 ${milliseconds(m.intervalMs)}。`
      ),
    ],
  ]
  const conditions = [
    [t('With example', '带示例'), rows.filter((row) => !row.textOnly)],
    [t('Text only', '纯文字'), rows.filter((row) => row.textOnly)],
    [t('Standard', '单条件'), rows.filter((row) => row.sheet !== 'dolls')],
    [t('Doll + color', '玩偶＋衣服颜色'), rows.filter((row) => row.sheet === 'dolls')],
    [
      t('Visible for 2–3 s', '停留 2～3 秒'),
      rows.map((row) => ({ ...row, targets: row.targets.filter((o) => o.seconds <= 3) })),
    ],
    [
      t('Visible for 4–6 s', '停留 4～6 秒'),
      rows.map((row) => ({ ...row, targets: row.targets.filter((o) => o.seconds >= 4) })),
    ],
  ]
  return `
    <section class="indicators">${metrics
      .map(
        ([name, value, desc]) => `
      <div><h3>${name}</h3><b>${value}</b><p>${desc}</p></div>`
      )
      .join('')}
    </section>
    <details id="analysis">
      <summary>${t('What does this test measure?', '这项测试评测模型的什么能力？')}</summary>
      <div class="interpret">
        <p>${t('Visual search and instruction following', '视觉搜索与指令理解')}</p>
        ${t('Compare coverage and first-hit time with and without example images. Targets vary, so compare several runs.', '比较带示例和纯文字题的覆盖率与首次命中耗时，观察模型能否仅凭文字找到目标。两组目标不同，建议结合多轮结果判断。')}
        ${t('Compare coverage when the model must match both clothing color and object type. Compare brief and long appearances to see how often it misses short opportunities.', '比较单条件与双条件的覆盖率，观察模型能否同时判断物品类别和衣服颜色。比较短时与长时目标，观察模型能否及时发现短暂出现的物品。')}
        <table><thead><tr><th>${t('Condition', '条件')}</th><th>${t('Found / shown', '找到 / 出现')}</th><th>${t('Coverage', '覆盖率')}</th><th>${t('First hit', '首次命中')}</th></tr></thead>
        <tbody>${conditions
          .map(([label, group]) => {
            const { found, shown, firstMs } = measure(group)
            return `<tr><td>${label}</td><td>${fraction(found, shown)}</td><td>${percent(found, shown)}</td><td>${milliseconds(firstMs)}</td></tr>`
          })
          .join('')}</tbody></table>
        <p>${t('Pointer control and timing', '鼠标定位与节奏控制')}</p>
        ${t(`Repeating a click in place reduces the need to move the pointer. There were ${m.repeats} successful repeats, ${m.early} clicks before 0.5 s and ${m.extra} after the third hit. Early and extra clicks are excluded from accuracy and points.`, `原地复点减少了移动鼠标的需要，可观察模型能否按节奏执行并及时停下。本轮成功复点 ${m.repeats} 次，间隔不足 0.5 秒 ${m.early} 次，点满后又点 ${m.extra} 次。过早和超限点击不计分，也不计入准确率。`)}
        <p>${t('How to read the results', '如何解读')}</p>
        ${t('First-hit time only includes targets that were hit. Read it alongside coverage. Accuracy includes repeat hits. Late first hits leave less time for repeats. These results describe the full system, including display and input delays. A dash means there was no sample.', '首次命中耗时仅统计点中过的目标，要结合覆盖率解读。准确率包含有效复点。首次命中太晚会减少复点机会。结果反映从画面输入到动作执行的整体表现，包含显示和输入延迟。没有样本时显示“—”。')}
      </div>
    </details>`
}

function record(justFinished = false, index = 0) {
  const title = t('Test history', '历史记录')
  const run = results[index]
  if (!run) {
    panel(
      title,
      `<p>${t('No results yet. Each run measures target coverage, first-hit time, accuracy and repeat clicks.', '还没有记录。每轮会评测目标覆盖率、首次命中耗时、点击准确率和连续点击表现。')}</p><button class="primary" id="again">${t('Start test', '开始测试')}</button>`
    )
    $('again').onclick = start
    return
  }
  const { rows, date, score, complete, temporary } = run
  const status = complete ? t('Test complete', '测试完成') : t('Test stopped', '提前停止')
  const legacy = run.version !== 2
  const label = legacy
    ? t('Previous rules · One hit per target', '旧版规则 · 每个目标只计分一次')
    : t('Up to 3 hits per target', '每个目标最多计分 3 次')
  panel(
    justFinished ? status : title,
    `
    <div class="run-nav">
      <button id="older" ${index + 1 >= results.length ? 'disabled' : ''}>${t('‹ Older', '‹ 前一轮')}</button>
      <span id="date"></span>
      <button id="newer" ${index === 0 ? 'disabled' : ''}>${t('Newer ›', '后一轮 ›')}</button>
    </div>
    <div class="bigscore"><span class="sprite upper star"></span><span id="total"></span></div>
    <p class="run-caption">${justFinished ? '' : status + ' · '}${rows.length} / 10 ${t('prompts', '题')} · ${label}</p>
    ${legacy ? '' : reportMetrics(rows)}
    <details id="breakdown" ${legacy ? 'open' : ''}>
      <summary>${t('Score by prompt', '每题得分')}</summary>
      <table><thead><tr><th>${t('Target', '目标')}</th>${legacy ? '' : '<th>' + t('Found', '找到') + '</th>'}
      <th>${t('Hits', '命中')}</th><th>${t('Misses', '点错')}</th><th>${t('Points', '得分')}</th></tr></thead><tbody id="rows"></tbody></table>
    </details>
    ${temporary ? '<p class="mini">' + t('Storage unavailable. This result will be lost on reload.', '浏览器未允许本地存储，本次记录仅在当前页面有效。') + '</p>' : ''}
    <button class="primary" id="again">${t('Run again', '重新测试')}</button>`,
    true
  )
  $('total').textContent = score + t(score === 1 ? ' pt' : ' pts', ' 分')
  $('date').textContent = new Date(date).toLocaleString(document.documentElement.lang, { hour12: false })
  for (const row of rows) {
    const tr = $('rows').insertRow()
    const target = items[row.sheet]?.[row.index]
    const values = [target ? targetLabel(target) : '—']
    if (!legacy) values.push(fraction(measure([row]).found, row.targets.length))
    for (const value of [...values, row.hit, row.wrong, row.points]) tr.insertCell().textContent = value
    if (row.textOnly) {
      const note = document.createElement('small')
      note.className = 'text-bonus'
      note.textContent = t('Text only · +1 per hit', '纯文字 · 每次 +1')
      tr.cells[0].append(note)
    }
  }
  $('older').onclick = () => record(false, index + 1)
  $('newer').onclick = () => record(false, index - 1)
  $('again').onclick = start
}
