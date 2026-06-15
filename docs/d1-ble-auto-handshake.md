# D1 BLE 自动接入与 Debug 代码说明

本文档说明当前首页中“连接选中设备”按钮的自动化流程，以及 BLE 单例的调试和恢复策略。

## 1. 页面入口

文件：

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

用户操作：

```text
开始扫描 -> 选择设备 -> 连接选中设备
```

之后自动执行：

```text
连接设备
发现服务并选择串口
启用 notify
简单身份验证
APP 身份验证
同步 RTC
获取设备状态
```

## 2. 流程状态

页面通过 `autoFlowSteps` 展示流程状态：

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

| status | 页面文案 | 含义 |
| --- | --- | --- |
| `pending` | 待执行 | 还未执行 |
| `running` | 进行中 | 当前步骤正在执行 |
| `done` | 完成 | 当前步骤已成功 |
| `error` | 失败 | 当前步骤失败 |

## 3. connectAndHandshake

核心函数：

```js
async function connectAndHandshake() {
  autoConnecting.value = true
  resetFlowStatus()
  try {
    const selectedDevice = devices.value.find(item => item.deviceId === selectedDeviceId.value) || selectedDeviceId.value

    setFlowStatus('connect', 'running')
    await d1Ble.connect(selectedDevice)
    connected.value = true
    syncPathFromBle()
    setFlowStatus('connect', 'done')

    setFlowStatus('serial', 'running')
    await d1Ble.autoSelectSerialPort()
    syncPathFromBle()
    setFlowStatus('serial', 'done')

    setFlowStatus('notify', 'running')
    await d1Ble.enableNotify()
    setFlowStatus('notify', 'done')

    setFlowStatus('simple', 'running')
    await d1Ble.sendAndWait(0x01, () => d1Ble.verifyDevice(), { label: '简单身份验证' })
    setFlowStatus('simple', 'done')

    setFlowStatus('app', 'running')
    await d1Ble.sendAndWait(0x02, () => d1Ble.verifyApp(), { label: 'APP 身份验证' })
    setFlowStatus('app', 'done')

    setFlowStatus('rtc', 'running')
    await d1Ble.sendAndWait(0x15, () => d1Ble.syncRtc(), { label: 'RTC 时间同步' })
    setFlowStatus('rtc', 'done')

    setFlowStatus('state', 'running')
    const stateFrame = await d1Ble.sendAndWait(0x03, () => d1Ble.requestDeviceState(), { label: '获取设备状态' })
    latestReadable.value = stateFrame.readable
    setFlowStatus('state', 'done')
  } catch (error) {
    const current = autoFlowSteps.value.find(item => item.status === 'running')
    if (current) setFlowStatus(current.key, 'error')
    throw error
  } finally {
    autoConnecting.value = false
    syncPathFromBle()
  }
}
```

注意：连接时优先传完整设备对象，避免适配器重置后 `d1Ble.devices` 已清空，仅传 `deviceId` 找不到设备。

## 4. BLE 单例入口

文件：

```text
utils/d1Ble.js
```

单例维护：

```text
deviceId
deviceName
deviceUid
serviceId
writeCharacteristicId
notifyCharacteristicId
devices
services
characteristics
receiveBuffer
waiters
lastSleepSegmentRequest
```

## 5. 监听注册

初始化适配器时注册：

```js
this.bindDeviceFound()
this.bindNotify()
this.bindConnectionState()
this.bindAdapterState()
this.bindMtuChange()
```

监听包括：

| 监听 | 用途 |
| --- | --- |
| `onBluetoothDeviceFound` | 扫描设备 |
| `onBLECharacteristicValueChange` | 接收 notify 数据 |
| `onBLEConnectionStateChange` | 感知连接断开 |
| `onBluetoothAdapterStateChange` | 感知适配器状态 |
| `onBLEMTUChange` | 记录 MTU 变化 |

每个监听都会打印日志，方便真机调试。

## 6. 连接与 MTU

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

  await sleep(BLE_SETTLE_DELAY_MS)
  await this.requestMtu(512).catch(...)
}
```

关键点：

- 连接前停止扫描。
- 设备 UID 从设备名 `_` 后 9 位提取。
- 连接后等待 500ms。
- 尝试申请 `MTU=512`，失败不阻断流程。

## 7. 服务和特征选择

```js
autoPickCharacteristics() {
  const writable = this.characteristics.find(item => item.properties && (item.properties.write || item.properties.writeNoResponse))
  const notify = this.characteristics.find(item => item.properties && (item.properties.notify || item.properties.indicate))
  this.writeCharacteristicId = writable ? writable.uuid : this.writeCharacteristicId
  this.notifyCharacteristicId = notify ? notify.uuid : this.notifyCharacteristicId
}
```

当前策略是通用自动选择，不硬编码 UUID。

## 8. sendAndWait

自动握手每一步都使用：

```js
async sendAndWait(commandCode, sender, options = {}) {
  const label = options.label || commandName(commandCode)
  const timeout = options.timeout || 5000
  const waitPromise = this.waitForFrame(frame => frame.commandCode === commandCode, timeout, label)
  const tx = await sender()
  this.log(`自动流程已发送：${label}`, tx)
  const frame = await waitPromise
  await sleep(options.settleDelay ?? BLE_SETTLE_DELAY_MS)
  return frame
}
```

顺序很重要：

1. 先注册等待器。
2. 再发送命令。
3. 等待对应 `Command_Code` 的反馈。
4. 收到反馈后再等 500ms，给设备状态机留出切换时间。

## 9. 写入队列与异常恢复

写入使用队列串行化：

```js
this.writeQueue = operation.catch(() => {})
```

每次写入后等待：

```js
await sleep(BLE_WRITE_GAP_MS)
```

当前等待常量：

```js
const BLE_SETTLE_DELAY_MS = 500
const BLE_WRITE_GAP_MS = 500
const BLE_ADAPTER_RESET_DELAY_MS = 800
```

如果写入遇到 BLE 运行态异常，会重置适配器：

```js
property not support
not connected
connection
10006
10007
10008
```

恢复逻辑：

```js
await this.resetAdapterRuntime('写入失败，已重置蓝牙适配器运行态')
```

这样可以避免清除记录或异常断开后，系统 BLE/GATT 缓存导致再次连接时卡在简单身份验证。

## 10. 断开策略

当前主动断开不是只关闭连接，而是重置整个蓝牙适配器运行态：

```js
async disconnect() {
  await this.resetAdapterRuntime('已断开设备连接，并重置蓝牙适配器')
}
```

`resetAdapterRuntime` 做的事：

```text
停止扫描
关闭 BLE 连接
关闭 BluetoothAdapter
清空运行态
等待 800ms
```

运行态清空包括：

```text
adapterOpened
scanning
deviceId
deviceName
deviceUid
serviceId
writeCharacteristicId
notifyCharacteristicId
devices
services
characteristics
receiveBuffer
lastSleepSegmentRequest
waiters
```

## 11. RX 解析与 Debug 日志

notify 入口：

```js
uni.onBLECharacteristicValueChange(result => {
  const bytes = Array.from(new Uint8Array(result.value || []))
  this.log('触发监听：onBLECharacteristicValueChange', {
    deviceId: result.deviceId,
    serviceId: result.serviceId,
    characteristicId: result.characteristicId,
    byteLength: bytes.length,
    hex: bytesToHex(bytes)
  })
  this.pushIncoming(bytes)
})
```

解析成功后：

```js
const frame = this.parseFrame(raw)
this.log('RX 接收并解析协议帧', frame.readable)
this.printRxDevLog(frame)
this.resolveFrameWaiters(frame)
this.emit('frame', frame)
```

控制台开发日志：

```text
[D1 BLE RX] 0x06 睡眠记录列表 MID=8
```

包含：

| 字段 | 用途 |
| --- | --- |
| `raw` | 原始 hex、bytes、byteLength |
| `structure` | 帧头、消息号、命令、长度、Payload、帧尾 |
| `readableJson` | 页面可读展示数据 |
| `parsedData` | 结构化业务数据，例如 records、samples |

## 12. 睡眠记录列表后的自动读取

页面收到 `0x06` 后：

```js
if (frame.commandCode === 0x06) {
  recordItems.value = frame.records || []
  autoReadStartedForList.value = false
  if (sleepReadMode.value === 'auto' && recordItems.value.length) {
    autoStartSleepRead()
  }
}
```

自动读取函数：

```js
async function autoReadAllSleepRecords() {
  const records = [...recordItems.value].sort((a, b) => Number(b.timestamp) - Number(a.timestamp))
  for (let recordCursor = 0; recordCursor < records.length; recordCursor += 1) {
    const record = records[recordCursor]
    const sampleCount = Number(record.sampleCount) || 0
    for (let start = 0; start < sampleCount; start += 32) {
      const count = Math.min(32, sampleCount - start)
      const result = await d1Ble.requestSleepSegmentAndWait({
        recordIndex: record.record,
        startIndex: start,
        count
      })
      const validSamples = normalizeRecordSamples(record, start, result.frame.samples)
      sleepSamples.value.push(...enrichRecordSamples(record, validSamples))
      rebuildSleepDateGroups()
    }
  }
}
```

## 13. 睡眠样本过滤和分组

越界过滤：

```js
function normalizeRecordSamples(record, start, samples) {
  const sampleCount = Number(record?.sampleCount) || 0
  return (samples || [])
    .map(sample => ({
      ...sample,
      absoluteIndex: start + sample.index
    }))
    .filter(sample => sample.absoluteIndex < sampleCount)
}
```

绝对时间转换：

```js
timestamp = record.timestamp + sample.absoluteIndex
dateText = YYYY-MM-DD
hourText = HH
timeText = HH:mm:ss
```

最终页面展示结构：

```js
[
  {
    date: 'YYYY-MM-DD',
    hours: [
      {
        hour: 'HH',
        samples: [...]
      }
    ]
  }
]
```

排序规则：

- 日期按最新在上。
- 小时按从晚到早。
- 同一小时内样本按时间从早到晚。

## 14. 手动读取保留能力

手动 tab 仍保留：

```text
Record
Start
Count
读取数据段
旧版0x07读取
上一段
下一段
```

手动读取也会使用同一套越界过滤。样本列表展示全部有效样本，奇数行使用浅灰背景。

## 15. 页面状态复位

页面断开时调用：

```js
resetConnectionState(reason)
```

会清空：

```text
连接状态
自动接入状态
服务/特征 UUID
设备名和 UID
最近解析结果
记录列表
睡眠样本
自动读取进度
手动读取参数
```

这样断开后页面不会保留旧设备、旧记录或旧样本。

