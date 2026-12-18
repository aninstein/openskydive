// The order of first appearance determines the position in assets/hanzi.webp.
const poems = [
  {
    name: '静夜思',
    author: '李白',
    lines: ['床前明月光', '疑是地上霜', '举头望明月', '低头思故乡'],
  },
  {
    name: '登高',
    author: '杜甫',
    lines: [
      '风急天高猿啸哀',
      '渚清沙白鸟飞回',
      '无边落木萧萧下',
      '不尽长江滚滚来',
      '万里悲秋常作客',
      '百年多病独登台',
      '艰难苦恨繁霜鬓',
      '潦倒新停浊酒杯',
    ],
  },
  {
    name: '登鹳雀楼',
    author: '王之涣',
    lines: ['白日依山尽', '黄河入海流', '欲穷千里目', '更上一层楼'],
  },
]
const hanzi = [...new Set(poems.flatMap((poem) => poem.lines).join(''))]
