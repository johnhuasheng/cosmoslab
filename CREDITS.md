# 素材与第三方组件

天体贴图来自公开的太空任务影像，已缩放、去接缝并合成法线图。处理脚本在 `tools/assets/`。

| 素材 | 来源 | 许可 |
| --- | --- | --- |
| 月球、火星、水星、金星（雷达）、木卫一至四、土卫、海卫一、冥王星、冥卫一、谷神星、火卫一 | USGS Astrogeology 全球镶嵌图 | 公有领域 |
| 地球地表、夜间灯光 | NASA Blue Marble / Black Marble，取自 three-globe 软件包附带的示例图 | 公有领域 |
| 地球云层 | Tom Patterson, Natural Earth III（shadedrelief.com） | 公有领域。来源凭文件名和记忆判断，未能在线核对 |
| 地球高程 | AWS Terrain Tiles | 开放数据，各数据源见其说明页 |
| 恒星表（41,411 颗） | d3-celestial，© 2015 Olaf Frohn | BSD-3-Clause |
| 手部识别模型与运行库 | Google MediaPipe | Apache-2.0 |

木星、土星、天王星、海王星、太阳、黑洞、星云、银河和所有自建天体由程序生成。所有声音由程序实时合成。

**并非真实影像的部分**：冥王星、冥卫一、海卫一、木卫四等天体有探测器未拍到或分辨率很低的区域，这些地方用镜像和填充补齐，只是示意。

主要依赖：Three.js、React、Zustand、Tailwind CSS、Vite、Electron（均为 MIT）。

恒星表许可全文：

> Copyright (c) 2015, Olaf Frohn. All rights reserved. Redistribution and use in source and binary forms, with or without modification, are permitted provided that the following conditions are met: 1. Redistributions of source code must retain the above copyright notice, this list of conditions and the following disclaimer. 2. Redistributions in binary form must reproduce the above copyright notice, this list of conditions and the following disclaimer in the documentation and/or other materials provided with the distribution. 3. Neither the name of the copyright holder nor the names of its contributors may be used to endorse or promote products derived from this software without specific prior written permission. THIS SOFTWARE IS PROVIDED BY THE COPYRIGHT HOLDERS AND CONTRIBUTORS "AS IS" AND ANY EXPRESS OR IMPLIED WARRANTIES, INCLUDING, BUT NOT LIMITED TO, THE IMPLIED WARRANTIES OF MERCHANTABILITY AND FITNESS FOR A PARTICULAR PURPOSE ARE DISCLAIMED. IN NO EVENT SHALL THE COPYRIGHT HOLDER OR CONTRIBUTORS BE LIABLE FOR ANY DIRECT, INDIRECT, INCIDENTAL, SPECIAL, EXEMPLARY, OR CONSEQUENTIAL DAMAGES ARISING IN ANY WAY OUT OF THE USE OF THIS SOFTWARE.
