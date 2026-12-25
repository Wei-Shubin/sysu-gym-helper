# 更新日志 (Changelog)

## v4.17.0 (2026-12-25)

基于代码与计算机科学角度的全面审阅修复以下问题：

- **修复（P1）高延迟下自动换场重试被 10s 窗口截断**：新增 `RETRY_DEADLINE_MS = 60_000`，已进入冲突重试（`attempts > 0`）的任务不再受首次提交 10s 窗口限制，避免 22:00 高峰期下单接口耗时 > 10s 时冲突换场机制失效。
- **修复（P1）缺日期补刷前提过严**：将补刷条件由 `rows.length > 0` 调整为 `dates.length > 0 || rows.length > 0`，只要日期条已渲染且不含目标日期即可按期补刷。
- **优化（P2）关键路径去同步 I/O 与布局抖动**：将选场与点击「预约」后的 `recordLog()` 移至 `.click()` 之后执行；将 `submitted` 阶段移出 `queueMicrotask` 循环，避免等待接口响应期间高频读取 `document.body.innerText` 触发强制回流。
- **修复（P2）Web Worker 双定时器竞态**：引入单调递增令牌 `timerSeq`，丢弃取消后的过期 Worker 消息。
- **修复（P2）场号优先降级单时段语义**：`priorityMode = 'court'` 且双时段组合全部不可用时，降级单时段会继续优先保住首选场号。
- **修复（P2）非数字场号剥离与弹窗遮罩误判**：`bookingVenueName()` 支持常见字母/VIP 场号后缀，`bookedSummaryOnTarget()` 同步传入候选场号校验；`isPageLoading()` 不再将普通弹窗 `.v-overlay--active` 误判为加载中。
- **容错与清理（P3）**：为 `save()` 与 `storeJob()` 的 Storage 写入添加 `try/catch` 保护；补刷重载前停止 Worker；移除未调用的 `syncServerTime()` 与 `findVisibleToast()` 死代码。

## v4.16.0

- 新增内联 `Blob` Web Worker 抗后台降频倒计时（支持 CSP 限制自动降级）。
- 隐藏面板中的 `提前刷新(ms)` 显式输入框，内部保留 `PRE_RELOAD_MS = 450`。
- 触发日志补充记录 `hidden` 与 `worker` 状态。

## v4.15.0

- 新增首屏候选场次状态快照日志（最多 4 个时段、8 个场号），并放宽无可用候选日志采样范围。
- 增加提前刷新早到守卫，未到开抢时间前不会消耗补刷次数。

## v4.14.0

- 提交后等待官网响应上限从 10s 延长至 30s，超过 3s 动态显示已等待秒数。
- 兼容 `.booking-venue` / `.booking-date` / `.booking-time` 分离结构的预约记录解析。
- 新增提交后后台接口耗时与状态码日志（`PerformanceResourceTiming`）。

## v4.13.0

- 新增「多偏好策略」选项：支持「时间段优先」与「场号优先」两种模式。
- 注入时机提前为 `@run-at document-end`，抢场阶段 DOM 变更改用 `queueMicrotask` 响应并缩短轮询间隔。
- 即时识别官网居中的「您已经预约成功。」自定义成功弹窗。

## v4.12.0 及更早版本

- 移除不可用的轻量刷新模式，统一采用到点整页刷新并在缺日期时自动补刷（最多 2 次）。
- 等待 Vue 初始全满占位模板加载完成（`NO_AVAIL_WAIT_MS = 3000`）。
- 支持面板自由拖拽、日期星期徽标、保留近 5 次运行日志及一键复制、冲突组合精确排重、被弹回首页自动跳回与人机验证安全停止。
