// 品牌名與規格集中在這裡。要換名字，只改這個檔案。
export const CONFIG = {
  brand: { zh: '塵', en: 'MOTE' },
  spec: { volume: '30 毫升', mass: '48 克', grain: '0.02 毫米', count: '37 億顆', time: '0.8 秒' },
  // 預購頁的種類。容量、重量、顆數都是照「一份」乘出來的，改規格時要一起改
  order: {
    portions: {
      half: { name: '半份', volume: '15 毫升', mass: '24 克', count: '18.5 億顆', note: '只夠變小東西，像眼鏡。' },
      one: { name: '一份', volume: '30 毫升', mass: '48 克', count: '37 億顆', note: '雨傘、手機、相機，一次變一樣。' },
      two: { name: '兩份', volume: '60 毫升', mass: '96 克', count: '74 億顆', note: '可以同時變兩樣，像手機加耳機。' },
    },
    finishes: { black: '黑', grey: '灰', white: '白' },
  },
  // 畫面上實際畫的粒子數（和產品設定的 37 億顆無關）
  particles: { desktop: 150000, mobile: 56000 },
  maxPixelRatio: 2,
};
