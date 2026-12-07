# 视频监控接入（WebRTC 低延迟方案）

本目录是把大屏里的**仿真视频卡**换成**真实低延迟视频**的接入模板，不影响现有演示页面。

- `mediamtx.yml` — 流媒体网关配置（RTSP 拉流 → WebRTC / LL-HLS / 录像）
- `whep-player.js` — 前端 WHEP 播放器（零依赖，自带断线重连 / 页面切走暂停）

---

## 一、为什么选 WebRTC

| 方案 | 端到端延迟 * | 云台 | 回放 | 双向对讲 | 部署 | 费用 |
| --- | --- | --- | --- | --- | --- | --- |
| **WebRTC（MediaMTX）** | **0.2 ~ 0.6 s** | 需对接设备 SDK | 需自建（内置录像） | 原生支持 | 一台现场工控机 | 0 |
| HTTP-FLV（SRS） | 1 ~ 3 s | 需对接 | 需自建 | 不支持 | 一台现场工控机 | 0 |
| LL-HLS | 2 ~ 5 s | 需对接 | 天然支持 | 不支持 | 一台现场工控机 | 0 |
| 萤石云 ezuikit | 1.5 ~ 4 s | 原生 | 原生 | 支持 | 无 | 按路年费 |

\* 经验区间，取决于摄像头 GOP、网络与客户端解码能力；隧道内专线/环网通常取下限。

**结论**：延迟最小 → WebRTC；功能最全 → 云平台。二者不能兼得。
现场自建、以「大屏实时墙」为主场景时，**MediaMTX + WebRTC** 是综合最优解：
回放用 MediaMTX 自带录像（`record: yes`），云台走海康 ISAPI / 大华 SDK 由服务端代理。

---

## 二、部署（Windows 现场工控机）

```bash
# 1. 下载 mediamtx_windows_amd64.zip，解压到一个固定目录，例如 D:\mediamtx
# 2. 用本目录的 mediamtx.yml 覆盖同名文件，改两处：
#    - webrtcAdditionalHosts: [这台机器的内网 IP]
#    - paths 里各摄像头的 rtsp:// 地址
# 3. 防火墙放行
netsh advfirewall firewall add rule name="mediamtx" dir=in action=allow protocol=TCP localport=8554,8889,9997
netsh advfirewall firewall add rule name="mediamtx-udp" dir=in action=allow protocol=UDP localport=8189
# 4. 启动
mediamtx.exe
```

**验证**：浏览器打开 `http://<服务器IP>:8889/cam01` —— MediaMTX 自带 WebRTC 测试页，能出画面说明链路通了。

摄像头 RTSP 地址规则：

- 海康：`rtsp://user:pass@ip:554/Streaming/Channels/101`（101 主码流 / 102 子码流）
- 大华：`rtsp://user:pass@ip:554/cam/realmonitor?channel=1&subtype=0`（0 主 / 1 子）

---

## 三、接入大屏（3 行）

```html
<script src="video/whep-player.js"></script>
<script>
  document.querySelectorAll('.video-wall .cam').forEach(function (cam, i) {
    Whep.mountOnCam(cam, 'http://192.168.7.103:8889/cam0' + (i + 1) + '/whep');
  });
</script>
```

`mountOnCam` 会自动插入 `<video>`、静音、`playsinline`，并把卡片右上角的 REC 圆点
按状态变色（绿=播放中 / 黄=重连 / 红=失败）。

建议同时把仿真层隐藏（保留信息栏更像监控画面）：

```css
.video-wall .cam__noise,
.video-wall .cam__scan { display: none; }
```

---

## 四、四个必踩的坑

1. **子码流**
   9 路 × 主码流 4 Mbps ≈ 36 Mbps，客户端和工控机都吃不消。
   多画面墙一律用子码流（512 K ~ 1 Mbps），单路放大时才切 `_hd` 主码流 path。
   `mediamtx.yml` 里 `camNN`（子）与 `camNN_hd`（主）就是为此成对配置的。

2. **`webrtcAdditionalHosts` 必须写成对外的内网 IP**
   不配的话，浏览器在 SDP 里拿到的是回环/错误网卡地址，表现为**一直 connecting、永不出画面**。
   这是 MediaMTX 最高频的部署故障。

3. **纯播放不需要 HTTPS**
   `RTCPeerConnection` 在 `http://` 页面下可正常工作，不需要证书。
   只有**麦克风对讲**（`getUserMedia`）才强制 HTTPS —— 若要做对讲，得先上证书或反向代理。

4. **🔴 H.265（HEVC）浏览器播不了，而且 MediaMTX 不转码**
   不少 MDVR / IPC 默认按 H.265 录制，RPST 拉出来 `ffprobe` 显示 `Video: hevc`，
   此时 MediaMTX 自带页可能能播（它用原生能力），但**浏览器 WebRTC 一定黑屏** ——
   因为 Chrome/Edge 的 WebRTC 只保证 H.264。
   MediaMTX 是转发器，**不做编解码转换**，所以必须在设备端把编码改成 H.264，
   或者在中间加一层 ffmpeg 转码（非常吃 CPU，一路 1080p 转码就能吃掉一核）。
   → 接入前先跑 `ffprobe`，看到 `h264` 再往下做。

---

## 五、换回演示模式

不引用 `whep-player.js` 即是原来的纯 CSS 仿真版本，两套互不干扰，方便现场无网时投屏演示。

---

## 六、车载 MDVR 接入（渣土车 / 罐车 / 自卸车）

### 能不能用 RTSP？分两类设备

| 设备类型 | 典型设备 | RTSP | 说明 |
| --- | --- | --- | --- |
| **品牌车载机** | 海康 DS-MP / M5504 系列、大华 MNVR | ✅ 支持 | 地址规则与 IPC 相同，**按通道号区分** |
| **部标机** | JT/T 1078 + 808 车机（营运车辆标配、中交兴路/博实结等） | ❌ 一般不开放 | 视频走 JT/T 1078 私有流媒体协议，必须先经平台转出 RTSP |

> 判断方法：能登录设备 Web 或厂家工具、里面有「网络服务 / RTSP」开关的就是前者；
> 只有 GPS 平台账号、没见过设备网页的，基本都是部标机。

### RTSP 地址规则（多通道是关键）

```
# 海康车载：通道 n → 主码流 n01、子码流 n02（n = 1..8）
rtsp://user:pass@ip:554/Streaming/Channels/102   # 通道1 子码流
rtsp://user:pass@ip:554/Streaming/Channels/202   # 通道2 子码流
rtsp://user:pass@ip:554/Streaming/Channels/801   # 通道8 主码流

# 大华车载：channel=n，subtype 0=主 1=子
rtsp://user:pass@ip:554/cam/realmonitor?channel=1&subtype=1
```

一台 4 通道 MDVR 会拆成 4 个 path（`mdvr01_ch1`…`mdvr01_ch4`），前端按车辆+通道组合展示。
**车机本地已在录像，`record` 建议关掉**，否则工地服务器再存一份。

### 真正的拦路虎是网络，不是协议

车载 4G 走运营商 NAT，**没有公网 IP，工地直接拉不到**。三种解法：

1. **VPN 组网**（WireGuard / 蒲公英 / ZeroTier）把车与工地并进同一网段 —— 最省事，之后 RTSP 直连即可；
2. **车机主动注册到 1078/GB28181 平台**（厂家平台，或自建 WVP-PRO / EasyGBS / LiveGBS），平台再转出 RTSP 喂给 MediaMTX；
   ⚠️ MediaMTX **本身不含 GB28181 / JT1078 信令**，无法直接接管部标机；
3. 车机绑固定公网 IP + 端口映射 —— 现场极少具备。

隧道内 4G 基本无信号：洞内只能本地录像，出洞或在 WiFi 覆盖区才回传。

---

### ✅ 局域网直连（车机与工地同一网段，推荐）

网络这一关直接不存在，RTSP 拉流，WebRTC 端到端 **0.2~0.5 s**。按这四条配即可：

1. **给 MDVR 绑静态 IP**（或在路由器做 DHCP 保留）。
   车机拿 DHCP 租约的话，IP 一变 `mediamtx.yml` 里所有 path 全黑，且没有任何报错提示 —— 这是局域网方案最高频的故障。
   建议与 PLC 同网段：`192.168.7.6x`。
2. **车机 WiFi 设成 STA / 客户端模式**接入工地 AP。
   若车机是 AP 模式（自己发热点），工地路由到不了车机网段，必须由工地路由器加静态路由，别指望自动发现。
3. **`webrtcAdditionalHosts` 写全工控机的业务网段 IP**。
   多网卡机器（本例有 `192.168.7.103` 与 `192.168.0.2`）两个都写上，大屏从哪个网段打开都能连。
4. **验证**：`ffprobe -rtsp_transport tcp -i rtsp://…` 出 `Video: h264` 再动配置。

> ⚠️ 带宽不再是瓶颈，**解码才是**。局域网千兆下 9 路 1080p 能拉得动，但核显同时解码会掉帧。
> 多画面墙仍用子码流；单路放大再切 `_hd` 主码流。

### 工程建议：车载别塞进大屏实时墙

- 4G 上行常见 1~2 Mbps，多路并发直接拖垮；
- 移动网络抖动会让 WebRTC 反复重连（`whep-player.js` 有退避重连，但画面会闪）；
- 更稳的做法：**车辆列表点开单路实时** + 超速/急刹/疲劳等事件自动抓拍回传，
  隧道工况下这比"盯着 9 宫格"实用得多。

### 验证链路

```bash
ffprobe -rtsp_transport tcp -i "rtsp://admin:pass@10.8.1.21:554/Streaming/Channels/102"
# 打印出 Stream #0:0: Video: h264 即通；超时先查 VPN / 端口 / 车机是否在线
```


---

## 七、跑不通时按这个顺序查

按**现象**定位，不要跳步 —— 90% 的问题落在前两行。

| 现象 | 大概率原因 | 怎么确认 |
| --- | --- | --- |
| `ffprobe` 直接超时 | 网络 / 端口 / **MDVR 的 IP 漂了** | `ping`；`Test-NetConnection <ip> -Port 554`；进路由器看租约 |
| `ffprobe` 报 401 / 404 | 账号密码错，或 RTSP 服务没开 | 浏览器登录设备网页，用同一账号验证 |
| `ffprobe` 出 `Video: hevc` | **H.265** | 设备端编码改 H.264（见坑 4），否则后面的都白做 |
| MediaMTX 自带页能播、大屏黑屏 | `webrtcAdditionalHosts` 写错 | 改成浏览器可达的 IP，重启 mediamtx |
| 大屏一直 `connecting` | UDP 8189 被防火墙拦 | 放行 UDP 8189；`chrome://webrtc-internals` 看 candidate 是否为空 |
| 能播但几秒就断 | 会话没释放 / 无人观看自动断开 | 看控制台日志；确认前端离开页面时调了 `destroy()` |
| 画面卡顿、掉帧 | 码流太大 / 核显解码到顶 | 切子码流；任务管理器看 GPU Video Decode 占用 |
| 手机能播、电脑不能 | 浏览器版本旧 | 换最新版 Chrome / Edge |

**看日志**：mediamtx 控制台会逐路打印 `[path cam01] [rtsp source] ready` / `ERR`，
出画面后是 `is reading from`，一眼能看出是哪一层断的。

**快速验证单路**（不碰大屏）：
浏览器打开 `http://<服务器IP>:8889/cam01` —— 出画面说明网关侧全通，问题只在前端。
