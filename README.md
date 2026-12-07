# Donec rursus videamus

一款第三人称 3D 叙事游戏。你是一只狐狸，从日落小岛出发，穿过海滩、雪景与雨中园林，沿路寻找故事的结尾。

## 游玩

部署完成后可在 [GitHub Pages](https://spectansaustrumcassiam.github.io/donec-rursus-videamus/) 游玩。本版本包含完整游戏、结尾书信和最终动画。

### 怎么玩

留意场景里的门、人物和道具。靠近并看向它们，画面出现提示后即可互动。到了《空水》，可以自己决定先试哪一杯。

| 设备 | 移动与视角 | 互动与读信 |
| --- | --- | --- |
| 电脑 | `WASD` 移动，点击画面后用鼠标转视角，也可用方向键调整视角 | 按 `E` 互动或收信。读信时点翻页按钮，或用 `←` 往后读、`→` 往回读 |
| 手机横屏 | 左手拖摇杆移动，右手在画面上拖动视角 | 点屏幕上的互动提示。读信时向左滑，点右上角收起 |

## 本地运行

需要 Node.js 20.19+（20.x）或 22.12+。

```sh
npm ci
npm run dev -- --port 5180
```

在浏览器打开 [localhost:5180](http://localhost:5180)。运行 `npm run build` 可生成 `dist/`。

## 版权与素材

项目作者及版权人是 **SpectansAustrumCassiam**。本项目有权授权的原创代码使用 [MIT 许可证](LICENSE)。第三方代码、模型、字体和贴图各自适用原许可，详见[第三方来源与致谢](THIRD-PARTY-LICENSES/CREDITS.md)。书信及其他非代码内容不随代码授予 MIT 许可。

游戏的旧版浏览器分块解压兼容使用 [fflate 0.8.2](https://github.com/101arrowz/fflate)，随 Three.js 提供，见 [MIT 许可](THIRD-PARTY-LICENSES/fflate.txt)。
