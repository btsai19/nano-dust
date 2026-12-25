# 奈米塵

概念產品網站，並非真實商品。純靜態，不需要建置。

- 本機預覽：`python3 -m http.server 5178`，打開 http://localhost:5178
- 品牌名、規格、粒子數：`js/config.js`
- 形狀建模與取點：`js/shapes.js`；shader：`js/shaders.js`；滑動腳本：`app.js`
- 預購頁：`order.html`、`order.js`，左邊的畫面在 `js/stage.js`；種類寫在 `js/config.js`。只是示範，不收款、不收資料
- 檢查用網址：`?still` 看減少動態版，`?nogl` 看沒有 WebGL 的文字版，`?bare` 遮住文字檢查形狀

套件：three 0.188.0（MIT）、GSAP 3.15.1（標準免費授權），從 jsDelivr 載入。
字型：Chiron Hei HK、Archivo（SIL OFL），從 Google Fonts 載入。
