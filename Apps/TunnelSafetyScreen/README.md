# 隧道施工安全管理平台 · 前端页面

参考站点 `sd.yongsixinxi.com`（隧道施工安全管理平台，Vue2 + Element UI + 天地图）的信息架构与视觉语言，
用**零依赖纯静态页面**重新实现的一套可运行前端：深蓝科技风大屏 + 登录页。

- 无构建、无框架、无 CDN 依赖，双击 `login.html` 即可运行（离线可用）
- 图表全部为手写 Canvas / SVG，不依赖 ECharts
- 数据为本地演示数据（结构与真实平台 `/largeScreen/*` 接口返回体保持一致）

---

## 一、运行

```bash
# 方式一：直接打开
start login.html      # 或用浏览器打开 Apps/TunnelSafetyScreen/login.html

# 方式二：起静态服务器（推荐，避免个别浏览器对 file:// 的限制）
python -m http.server 8123
# 访问 http://127.0.0.1:8123/login.html
```

**演示账号**：`root` / `root@2025`（纯前端校验，不请求后端）

> 也可以直接打开 `index.html` 查看大屏，无需先登录。

---

## 二、目录结构

```
TunnelSafetyScreen/
├─ login.html                 登录页
├─ index.html                 大屏主界面（总览 / 人员定位 / 气体监测 / 安全步距）
└─ assets/
   ├─ css/
   │  ├─ base.css             设计令牌（配色/字体/面板/标签等通用件）
   │  ├─ login.css            登录页样式（隧道透视背景、登录卡）
   │  └─ screen.css           大屏布局与各业务面板
   └─ js/
      ├─ mock.js              演示数据（字段对齐真实接口）
      ├─ chart.js             极简 Canvas 图表库：bars / lines / spark
      ├─ screen.js            大屏交互（缩放、时钟、视图切换、实时预警、视频弹窗）
      └─ login.js             登录校验与跳转
```

---

## 三、设计要点

| 项目 | 说明 |
| --- | --- |
| 设计稿尺寸 | 1920 × 1080，`#screen` 整体等比 `scale` 适配任意分辨率（1366 / 1920 / 2560 已验证） |
| 配色 | 深蓝底 `#030b1c ~ #072046`，主色 `#2f8dff`，强调 `#38e1ff`，告警 `#ff7a2f` / `#ffc845` / `#ff4d5e` |
| 面板语言 | 半透明蓝底 + 1px 蓝边 + 对角高亮角标；标题为「橙色楔形 + 蓝色渐变斜切」 |
| 数字 | `Bahnschrift` 等窄体等宽数字 + 青色光晕，模拟大屏数显 |
| 布局 | 顶部栏 88px / 三栏（424 · 自适应 · 424）/ 底部预警滚动条 44px |

### 多单位气体图为什么不用一张折线图

氧气（%）与二氧化碳（ppm）量纲相差三个数量级，挤在同一坐标轴上氧气会被压成一条直线。
因此 `气体监测` 视图改为**小倍数图（small multiples）**：每项一个独立量程的迷你趋势图，
末点严格等于当前值，阈值线仅在进入量程时显示。

---

## 四、功能清单

**登录页**
- 隧道透视背景下沉式光晕（纯 CSS 渐变 + SVG 导轨，无位图）
- 用户名 2~13 / 密码 6~32 校验、密码显隐、记住账号（localStorage）
- 扫码登录浮层、校验失败逐字段提示、登录成功跳转大屏

**大屏**
- 顶部：品牌 / 视图导航 / 项目切换 / 实时时钟 / 视频监控 / 全屏 / 退出
- 左侧：项目概况 KPI（数字滚动）、人员考勤（环形 + 近 7 日柱状）、车辆考勤
- 中间：
  - **隧道施工平面示意**（SVG）：双洞、横通道、斜井、洞口、二衬完成线、掌子面、桩号标尺、人员与车辆点位
  - **人员定位**：工种分布横向条
  - **气体监测**：6 项四象限迷你趋势
  - **安全步距**：三台阶法纵剖面 + 距离标注 + 超限提示
  - 视频墙（4 路，带扫描线与时间戳）
- 右侧：预警统计（近 7 日多序列折线）、安全步距仪表、环境监测列表
- 底部：实时预警无缝滚动（悬停暂停）
- 视频监控弹窗（6 路）：ESC / 点遮罩关闭

---

## 五、数据对接说明

演示数据在 `assets/js/mock.js`，字段刻意对齐真实平台的返回结构，替换为真实接口时改这一个文件即可：

| 页面区域 | 真实接口（参考站点） | 关键字段 |
| --- | --- | --- |
| 项目概况 | `POST /stage-api/largeScreen/statisticsMultipleItemCount` | `tunnelCount` / `personCount` / `carCount` / `deviceCount` |
| 人员考勤 | `POST /stage-api/largeScreen/personnelAttendance` | `data.totalNumber` / `monthNumber` / `holeNumber` |
| 车辆考勤 | `POST /stage-api/largeScreen/carAttendance` | 同上结构 |
| 预警统计 | `POST /stage-api/largeScreen/earlyWarningData`、`warningStatistics` | `worker` / `pace` / `environment` / `car` |
| 气体监测 | `POST /stage-api/largeScreen/gasData`、`gasDayStatistics` | `gasName` / `avgArray` |
| 隧道进度 | `POST /stage-api/largeScreen/tunnelProgress` | `pileNoMark` / `invert` / `lining` |
| 人员定位 | `POST /stage-api/largeScreen/personInTunnel` | 洞内人员列表 |
| 视频监控 | `POST /stage-api/largeScreen/videoMonitoring` | 点位树 |
| 项目树 | `POST /stage-api/largeScreen/login` 返回 `departmentList` | `itemName` / `deptId` / `itemId` |

接入真实后端时注意两点（读自参考站前端包）：

1. **鉴权头是 `lg-authorization`**（不是 `Authorization`）。
2. **登录密码需先加密**：AES-128-CBC，`key = 1234567890abcdef`，`iv = abcdef1234567890`，PKCS7，输出 Base64。

```js
// 与参考站 handleLoginClick 等价的加密实现
const crypto = require('crypto');
const enc = (pwd) => {
  const c = crypto.createCipheriv('aes-128-cbc',
    Buffer.from('1234567890abcdef'), Buffer.from('abcdef1234567890'));
  return Buffer.concat([c.update(pwd, 'utf8'), c.final()]).toString('base64');
};
```

---

## 六、二次开发

- **改配色**：只改 `assets/css/base.css` 顶部 `:root` 的令牌，全局跟随。
- **改尺寸**：`#screen` 固定 1920×1080，`screen.js` 的 `fit()` 负责等比缩放，改设计稿尺寸只需同步这两处。
- **加一块面板**：复制 `index.html` 中任意 `<section class="panel">`，`style="flex:x"` 控制它在列内的占比。
- **加图表**：`Chart.bars / Chart.lines / Chart.spark` 传入 canvas 与配置即可，内部已处理 DPR 与重绘。
