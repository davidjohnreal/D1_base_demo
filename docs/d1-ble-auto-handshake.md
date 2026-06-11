# D1 BLE 自动接入流程代码说明

本文档说明当前首页中“连接选中设备”按钮自动完成的前置流程。用户操作只需要：

```text
开始扫描 -> 选择设备 -> 连接选中设备
```

点击连接后，代码会自动执行：

```text
连接设备
发现服务并选择串口
启用 notify
简单身份验证
APP 身份验证
同步 RTC
获取设备状态
```

后续 `实时状态`、`记录列表`、`清除记录`、`读取数据段` 仍保留手动按钮。

## 入口位置

页面入口在：

```text
pages/index/index.vue
```

按钮：

```vue
<button
  size="mini"
  type="primary"
  :disabled="autoConnecting"
  @click="run('连接并自动接入', connectAndHandshake)"
>
  连接选中设备
</button>
```

真正的自动流程函数：

```js
async function connectAndHandshake() {
  autoConnecting.value = true
  resetFlowStatus()
  try {
    ...
  } finally {
    autoConnecting.value = false
    syncPathFromBle()
  }
}
```

`autoConnecting` 用来避免流程执行中重复点击。

`autoFlowSteps` 用来显示每一步状态：

```js
const autoFlowSteps = ref([
  { key: 'connect', label: '连接设备', status: 'pending' },
  { key: 'serial', label: '发现服务并选择串口', status: 'pending' },
  { key: 'notify', label: '启用 notify', status: 'pending' },
  { key: 'simple', label: '简单身份验证', status: 'pending' },
  { key: 'app', label: 'APP 身份验证', status: 'pending' },
  { key: 'rtc', label: '同步 RTC', status: 'pending' },
  { key: 'state', label: '获取设备状态', status: 'pending' }
])
```

状态含义：

| status | 含义 |
| --- | --- |
| `pending` | 等待执行 |
| `running` | 正在执行 |
| `done` | 已完成 |
| `error` | 失败 |

## 1. 连接设备

页面代码：

```js
setFlowStatus('connect', 'running')
await d1Ble.connect(selectedDeviceId.value)
connected.value = true
syncPathFromBle()
setFlowStatus('connect', 'done')
```

单例实现：

```js
async connect(device) {
  const target = typeof device === 'string'
    ? this.devices.find(item => item.deviceId === device)
    : device

  await this.stopDiscovery().catch(() => {})
  await uniCall('createBLEConnection', { deviceId: target.deviceId })

  this.deviceId = target.deviceId
  this.deviceName = target.name || target.localName || ''
  this.deviceUid = this.extractDeviceUid(this.deviceName)

  await sleep(500)
  await this.requestMtu(512).catch(...)
}
```

做的事情：

1. 找到用户选中的 BLE 设备。
2. 停止扫描。
3. 调 `uni.createBLEConnection` 建立连接。
4. 从设备名中提取 `_` 后 9 位 UID。
5. 尝试申请 `MTU=512`，方便后续较长数据包整帧传输。

## 2. 发现服务并选择串口

页面代码：

```js
setFlowStatus('serial', 'running')
await d1Ble.autoSelectSerialPort()
syncPathFromBle()
setFlowStatus('serial', 'done')
```

单例实现：

```js
async autoSelectSerialPort() {
  const services = this.services.length ? this.services : await this.discoverServices()
  for (const service of services) {
    await this.discoverCharacteristics(service.uuid)
    if (this.writeCharacteristicId && this.notifyCharacteristicId) {
      return {
        serviceId: this.serviceId,
        writeCharacteristicId: this.writeCharacteristicId,
        notifyCharacteristicId: this.notifyCharacteristicId
      }
    }
  }
  throw new Error('未找到同时支持 write 与 notify/indicate 的服务')
}
```

做的事情：

1. 调 `uni.getBLEDeviceServices` 获取服务列表。
2. 对每个服务调 `uni.getBLEDeviceCharacteristics`。
3. 自动选择第一个支持 `write/writeNoResponse` 的特征作为写特征。
4. 自动选择第一个支持 `notify/indicate` 的特征作为通知特征。

当前硬件 demo 使用 Nordic UART：

```text
Service UUID: 6E400001-B5A3-F393-E0A9-E50E24DCCA9E
Write  UUID: 6E400002-B5A3-F393-E0A9-E50E24DCCA9E
Notify UUID: 6E400003-B5A3-F393-E0A9-E50E24DCCA9E
```

自动选择逻辑是通用的；如果后续确认 UUID 固定，可以再改成优先匹配这三个 UUID。

## 3. 启用 notify

页面代码：

```js
setFlowStatus('notify', 'running')
await d1Ble.enableNotify()
setFlowStatus('notify', 'done')
```

单例实现：

```js
async enableNotify() {
  this.ensureBlePath(true)
  await uniCall('notifyBLECharacteristicValueChange', {
    state: true,
    deviceId: this.deviceId,
    serviceId: this.serviceId,
    characteristicId: this.notifyCharacteristicId
  })
  await sleep(BLE_SETTLE_DELAY_MS)
}
```

notify 必须先启用，后续设备反馈才会触发：

```js
uni.onBLECharacteristicValueChange(result => {
  const bytes = Array.from(new Uint8Array(result.value || []))
  this.pushIncoming(bytes)
})
```

## 4. 简单身份验证

页面代码：

```js
setFlowStatus('simple', 'running')
await d1Ble.sendAndWait(0x01, () => d1Ble.verifyDevice(), {
  label: '简单身份验证'
})
setFlowStatus('simple', 'done')
```

发送命令：

```js
async verifyDevice() {
  return this.sendCommand(0x01)
}
```

发送帧格式：

```text
55 5B
Message_ID 两字节
01
00
5D 55
```

等待反馈：

```js
sendAndWait(0x01, ...)
```

也就是等待设备返回 `Command_Code = 0x01`。

成功反馈中应该包含：

```text
This is Tianyu sleepingMonitor...
```

## 5. APP 身份验证

页面代码：

```js
setFlowStatus('app', 'running')
await d1Ble.sendAndWait(0x02, () => d1Ble.verifyApp(), {
  label: 'APP 身份验证'
})
setFlowStatus('app', 'done')
```

单例实现：

```js
async verifyApp() {
  if (!this.deviceUid) {
    throw new Error('设备名中没有解析到 9 字节 UID，例如 TYSM_123456789')
  }
  const plainText = `${APP_AUTH_PREFIX}${this.deviceUid}`
  const encryptedText = this.encryptToHex(plainText, APP_AUTH_PASSWORD)
  return this.sendCommand(0x02, encryptedText)
}
```

认证常量：

```js
const APP_AUTH_UID_LENGTH = 9
const APP_AUTH_PREFIX = '000'
const APP_AUTH_PASSWORD = 'Ha909096'
```

认证算法对齐安卓 demo：

```text
设备名：TYSM_123456789
设备 UID：123456789
认证明文：000123456789
密钥：Ha909096
密文：SimpleEncrypt.encryptToHex(认证明文, 密钥)
```

发送帧总长度是 32 字节：

```text
2 字节帧头
2 字节 Message_ID
1 字节 Command_Code = 0x02
1 字节 Payload_Length = 0x18
24 字节 Payload ASCII HEX
2 字节帧尾
```

等待反馈：

```js
sendAndWait(0x02, ...)
```

成功反馈：

```text
&AOK&
```

失败反馈：

```text
&NOK&
```

## 6. 同步 RTC

页面代码：

```js
setFlowStatus('rtc', 'running')
await d1Ble.sendAndWait(0x15, () => d1Ble.syncRtc(), {
  label: 'RTC 时间同步'
})
setFlowStatus('rtc', 'done')
```

单例实现：

```js
async syncRtc(date = new Date()) {
  const start = new Date(date)
  start.setHours(0, 0, 0, 0)
  const dayBase = Math.floor(start.getTime() / 1000).toString().padStart(10, '0')
  const delta = Math.floor((date.getTime() - start.getTime()) / 1000).toString().padStart(5, '0')
  return this.sendCommand(0x15, `${dayBase},${delta}`)
}
```

Payload：

```text
当天零点 Unix 秒,当天已过秒数
```

例如：

```text
1780502400,34567
```

等待反馈：

```js
sendAndWait(0x15, ...)
```

成功反馈：

```text
&AOK&
```

## 7. 获取设备状态

页面代码：

```js
setFlowStatus('state', 'running')
const stateFrame = await d1Ble.sendAndWait(0x03, () => d1Ble.requestDeviceState(), {
  label: '获取设备状态'
})
latestReadable.value = stateFrame.readable
setFlowStatus('state', 'done')
```

单例实现：

```js
async requestDeviceState() {
  return this.sendCommand(0x03)
}
```

等待反馈：

```js
sendAndWait(0x03, ...)
```

成功后会更新页面的 `最近解析结果`。

状态含义：

| MSTA | 含义 |
| --- | --- |
| `DSYN` | 等待睡眠数据同步 |
| `DCLR` | 睡眠数据清除中 |
| `NWAT` | 工作等待状态 |
| `PSAP` | 预采样状态 |
| `RSAP` | 真采样状态 |
| `HSAP` | 暂停采样状态 |

## sendAndWait 的作用

自动流程使用：

```js
async sendAndWait(commandCode, sender, options = {}) {
  const waitPromise = this.waitForFrame(
    frame => frame.commandCode === commandCode,
    timeout,
    label
  )
  const tx = await sender()
  this.log(`自动流程已发送：${label}`, tx)
  return waitPromise
}
```

它做两件事：

1. 先注册一个等待器，等待指定 `Command_Code` 的 RX 反馈。
2. 再发送对应命令。

这样可以避免“命令发出去了，但设备没回也继续执行下一步”的问题。

调试阶段每个关键 BLE 操作之间会留出稳定等待：

```js
const BLE_SETTLE_DELAY_MS = 500
const BLE_WRITE_GAP_MS = 500
```

当前用法：

| 等待点 | 时长 | 目的 |
| --- | --- | --- |
| 建立连接后 | 500ms | 等待系统 GATT 状态稳定，再申请 MTU |
| 启用 notify 后 | 500ms | 等待 CCCD 写入和设备端通知通道稳定 |
| 每次 write 后 | 500ms | 避免连续写入过快导致设备端处理不过来 |
| 每次自动命令收到反馈后 | 500ms | 给设备状态机留出切换时间，再进入下一步 |

等待器由 `waitForFrame` 创建：

```js
waitForFrame(predicate, timeout = 5000, label = '协议反馈') {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => {
      this.waiters = this.waiters.filter(item => item.resolve !== resolve)
      reject(new Error(`${label} 等待反馈超时`))
    }, timeout)
    this.waiters.push({ predicate, resolve, reject, timer, label })
  })
}
```

收到设备反馈后，在 `consumeFrames()` 中解析协议帧：

```js
const frame = this.parseFrame(raw)
this.resolveFrameWaiters(frame)
this.emit('frame', frame)
```

`resolveFrameWaiters(frame)` 会找到匹配的等待器并结束等待：

```js
if (waiter.predicate(frame)) {
  clearTimeout(waiter.timer)
  waiter.resolve(frame)
}
```

## RX 控制台开发日志

每次收到蓝牙端 notify 并成功解析成协议帧后，单例会调用：

```js
this.printRxDevLog(frame)
```

控制台会输出：

```text
[D1 BLE RX] 0x06 睡眠记录列表 MID=8
```

其中包含四块数据：

```js
{
  raw: {
    hex: '55 5B ... 5D 55',
    bytes: [85, 91, ...],
    byteLength: 38
  },
  structure: {
    head: '55 5B',
    messageId: 8,
    commandCode: 6,
    commandHex: '0x06',
    commandName: '睡眠记录列表',
    lengthField: 38,
    payloadLength: 30,
    payloadHex: '26 53 ...',
    payloadText: '&STA=EXIST,0=00087_1780450123&',
    tail: '5D 55'
  },
  readableJson: {
    title: '睡眠记录列表反馈',
    result: '存在 1 条记录',
    records: [...]
  },
  parsedData: {
    payload: { STA: 'EXIST', 0: '00087_1780450123' },
    records: [...],
    samples: []
  }
}
```

字段含义：

| 字段 | 用途 |
| --- | --- |
| `raw` | 原始蓝牙数据，适合发给硬件对照 |
| `structure` | 按协议拆开的帧头、消息号、命令、长度、Payload、帧尾 |
| `readableJson` | 页面可读展示使用的数据 |
| `parsedData` | 进一步结构化后的业务数据，比如记录列表、睡眠样本 |

## 后续手动保留的原因

目前 `0x17` 读取睡眠数据段仍需和硬件确认，所以这些按钮保留手动：

```text
实时状态 0x13
记录列表 0x06
清除记录 0x08
读取睡眠数据段 0x17
```

等 `0x17` 的响应格式和触发条件确认后，再把记录列表和分段读取继续自动化。

## 断开后的状态复位

设备可能由三种方式断开：

```text
用户点击断开
用户关闭蓝牙适配器
系统触发 onBLEConnectionStateChange connected=false
```

页面统一调用：

```js
resetConnectionState(reason)
```

会清空：

```text
连接状态
自动接入流程状态
设备名和 UID
服务 UUID
Write/Notify 特征 UUID
服务/特征列表
最近解析结果
记录列表
睡眠样本
读取参数
等待数据段返回状态
```

单例内部统一调用：

```js
resetConnectionRuntime()
```

会清空：

```text
deviceId
deviceName
deviceUid
serviceId
writeCharacteristicId
notifyCharacteristicId
services
characteristics
receiveBuffer
waiters
```

其中 `waiters` 是自动流程里等待设备反馈的 Promise 队列。断开时会统一 reject，避免设备已断开但流程仍在等待反馈。
