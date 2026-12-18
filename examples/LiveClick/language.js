// Explicit URLs make the UI language repeatable across test sessions.
const en = new URLSearchParams(location.search).get('lang') !== 'zh'
const t = (english, chinese) => (en ? english : chinese)
document.documentElement.lang = t('en', 'zh-CN')
document.querySelectorAll('[data-zh]').forEach((el) => {
  if (!en) el.textContent = el.dataset.zh
})
const langQuery = t('?lang=en', '?lang=zh')
const colors = { 红: 'red', 橙: 'orange', 黄: 'yellow', 绿: 'green', 蓝: 'blue', 紫: 'purple' }
const characters = {
  小兔: 'rabbit',
  小熊: 'bear',
  小猫: 'kitten',
  熊猫: 'panda',
  小狗: 'puppy',
  小鸭: 'duckling',
}
const names = {
  老虎: 'tiger',
  狮子: 'lion',
  大象: 'elephant',
  长颈鹿: 'giraffe',
  金鱼: 'goldfish',
  小老鼠: 'mouse',
  乌龟: 'turtle',
  绵羊: 'sheep',
  西瓜: 'watermelon',
  葡萄: 'grapes',
  草莓: 'strawberry',
  苹果: 'apple',
  香蕉: 'bananas',
  梨: 'pear',
  橘子: 'orange',
  樱桃: 'cherries',
}
function itemName({ sheet, name }) {
  if (!en) return name
  if (sheet === 'dolls' || sheet === 'outfits')
    return characters[name.slice(2)] + ' in ' + colors[name[0]]
  return sheet === 'toys' ? names[name] : name
}
function targetLabel(item) {
  if (!en) return item.label
  switch (item.sheet) {
    case 'dolls':
    case 'outfits':
      return 'dolls in ' + colors[item.name[0]]
    case 'upper':
      return 'uppercase ' + item.name
    case 'lower':
      return 'lowercase ' + item.name
    case 'hanzi':
      return 'the character “' + item.name + '”'
    default:
      return 'the ' + itemName(item)
  }
}
