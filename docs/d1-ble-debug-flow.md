# D1 睡眠指环 BLE 调试流程

本文档对应当前首页 `D1 睡眠指环 BLE 调试台` 的最终调试流程。当前版本已经把连接后的前置接入流程自动化，页面主要保留：

- 搜索蓝牙设备
- 选择设备并连接
- 自动完成握手和接入
- 手动/自动读取睡眠记录和数据
- 清除记录
- 查看日志和最近解析结果

## 0. 调试准备

1. 使用 HBuilderX 真机运行到 Android/iOS 设备。
2. 打开手机蓝牙，并允许 App 蓝牙、定位等权限。
3. 确认 D1 指环处于可连接状态，广播名类似 `TYSM_123456789`。
4. 建议每轮测试前点击日志区的 `清空日志`。

## 1. 搜索蓝牙设备

点击：`开始扫描`

当前代码会在扫描前自动初始化蓝牙适配器：

```js
if (!this.adapterOpened) {
  await this.initAdapter()
}
```

期望日志：

```text
蓝牙适配器已初始化
开始扫描 BLE 设备
触发监听：onBluetoothDeviceFound
```

页面会显示扫描到的设备。优先选择名称以 `TYSM_` 开头的设备。

如果没有设备：

1. 确认设备没有被其他手机连接。
2. 点击 `停止扫描` 后重新 `开始扫描`。
3. 靠近设备重新扫描。

## 2. 连接并自动接入

选择设备后点击：`连接选中设备`

当前按钮会自动执行：

```text
连接设备
发现服务并选择串口
启用 notify
简单身份验证
APP 身份验证
同步 RTC
获取设备状态
```

页面的流程列表会显示每一步状态：

| 状态 | 含义 |
| --- | --- |
| `待执行` | 还未开始 |
| `进行中` | 当前正在执行 |
| `完成` | 当前步骤成功 |
| `失败` | 当前步骤失败 |

## 3. 自动连接内部步骤

### 3.1 连接设备

页面会把当前选中的设备对象传给单例：

```js
const selectedDevice = devices.value.find(item => item.deviceId === selectedDeviceId.value) || selectedDeviceId.value
await d1Ble.connect(selectedDevice)
```

单例会：

1. 停止扫描。
2. 调 `uni.createBLEConnection`。
3. 保存 `deviceId`、`deviceName`。
4. 从设备名 `_` 后提取 9 位 UID。
5. 申请 `MTU=512`。

### 3.2 发现服务并选择串口

代码会遍历服务和特征：

```js
await d1Ble.autoSelectSerialPort()
```

自动选择规则：

- 第一个支持 `write` 或 `writeNoResponse` 的特征作为 `Write 特征`
- 第一个支持 `notify` 或 `indicate` 的特征作为 `Notify 特征`

当前设备常见 Nordic UART UUID：

```text
Service: 6E400001-B5A3-F393-E0A9-E50E24DCCA9E
Write:   6E400002-B5A3-F393-E0A9-E50E24DCCA9E
Notify:  6E400003-B5A3-F393-E0A9-E50E24DCCA9E
```

### 3.3 启用 notify

```js
await d1Ble.enableNotify()
```

后续设备所有反馈都通过：

```js
uni.onBLECharacteristicValueChange(...)
```

进入接收缓冲区，然后解析协议帧。

### 3.4 简单身份验证

发送：

```text
Command_Code = 0x01
Payload_Length = 0
```

期望反馈 Payload 包含：

```text
This is Tianyu sleepingMonitor...
```

### 3.5 APP 身份验证

当前实现对齐硬件 Android demo：

```text
设备 UID = 设备名 "_" 后 9 位
认证明文 = 000 + 设备 UID
密钥 = Ha909096
认证密文 = 明文逐字节 XOR 密钥循环位后转 HEX 字符串
```

发送：

```text
Command_Code = 0x02
Payload_Length = 0x18
Payload = 24 字节 ASCII HEX 密文
```

期望反馈：

```text
&AOK&
```

失败反馈：

```text
&NOK&
```

### 3.6 同步 RTC

发送：

```text
Command_Code = 0x15
Payload = 当天零点Unix秒,当天已过秒数
```

Payload 示例：

```text
1780588800,34567
```

期望反馈：

```text
&AOK&
```

### 3.7 获取设备状态

发送：

```text
Command_Code = 0x03
Payload_Length = 0
```

期望反馈：

```text
&MSTA=XXXX&
```

状态含义：

| 状态 | 含义 |
| --- | --- |
| `DSYN` | 已存储睡眠监测数据，等待同步 |
| `DCLR` | 睡眠监测数据清除中 |
| `NWAT` | 工作等待状态 |
| `PSAP` | 预采样状态 |
| `RSAP` | 真采样状态 |
| `HSAP` | 暂停采样状态 |

## 4. 后续数据调试按钮

自动接入完成后，保留以下调试按钮：

| 按钮 | 命令 | 说明 |
| --- | --- | --- |
| `安卓0x06` | `0x06` Android demo 格式 | 发送不带标准长度字段的记录列表命令 |
| `实时状态` | `0x13` | 获取实时状态，反馈通常是 `0x30` |
| `记录列表` | `0x06` | 获取睡眠记录列表 |
| `清除记录` | `0x08` | 清除设备睡眠记录 |

## 5. 实时状态

点击：`实时状态`

发送：

```text
Command_Code = 0x13
Payload = 1
```

协议中实时状态反馈较特殊：

```text
Message_ID = 0xFFFF
Command_Code = 0x30
```

可能反馈：

```text
&MSTA=NWAT&
&MSTA=PSAP,SPO2=982,HR=798&
&MSTA=PSAP,SPO2=XXX,HR=XXX&
```

数值换算：

- `SPO2=982` 表示血氧 `98.2%`
- `HR=798` 表示心率 `79.8 bpm`
- `XXX` 表示当前数据尚未稳定

## 6. 获取睡眠记录列表

点击：`记录列表`

发送：

```text
Command_Code = 0x06
Payload_Length = 0
```

无记录反馈：

```text
&STA=UNEXIST&
```

有记录反馈：

```text
&STA=EXIST,0=00085_1780450123&
```

字段含义：

| 字段 | 含义 |
| --- | --- |
| `0` | Record 索引 |
| `00085` | `sampleCount`，样本总数，约等于秒数 |
| `1780450123` | 记录开始时间 Unix 秒 |

页面收到 `0x06` 后会更新 `recordItems`。如果当前在 `自动读取` tab，会自动开始遍历记录读取睡眠数据。

## 7. 睡眠数据分段读取

页面有两个 tab：

```text
自动读取
手动读取
```

默认选中：`自动读取`

### 7.1 自动读取

获取记录列表后，自动读取流程会遍历 `recordItems`：

```js
for (let start = 0; start < sampleCount; start += 32) {
  const count = Math.min(32, sampleCount - start)
  await d1Ble.requestSleepSegmentAndWait({
    recordIndex: record.record,
    startIndex: start,
    count
  })
}
```

关键点：

- 每段最多读取 32 条。
- 最后一段不会固定读 32 条，而是按剩余数量读取。
- 每段返回的样本会转换为绝对时间。

转换字段：

```js
absoluteIndex = startIndex + sample.index
timestamp = record.timestamp + absoluteIndex
dateText = YYYY-MM-DD
hourText = HH
timeText = HH:mm:ss
```

页面展示结构：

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

- 日期：最新日期在最上面。
- 小时：当前按从晚到早排序。
- 同一小时内样本：按时间从早到晚排序。

### 7.2 手动读取

手动读取保留参数：

| 参数 | 含义 |
| --- | --- |
| `Record` | 记录索引，来自记录列表 |
| `Start` | 从该记录第几个样本开始读 |
| `Count` | 本次读取样本数量 |

点击：`读取数据段`

发送命令：

```text
Command_Code = 0x17
Record_index = 1 字节
Start_index = 3 字节，大端
Get_Count = 1 字节
```

示例：读取 Record 0，从第 64 条开始读 32 条：

```text
55 5B 00 07 17 00 00 00 40 20 5D 55
```

页面会展示全部有效样本，不再只显示前 12 条。奇数行使用浅灰色背景，方便读取。

### 7.3 越界补全过滤

设备在读取超过记录总秒数时，可能返回默认补充值。例如记录只有 85 秒，手动读取：

```text
Start = 64
Count = 32
```

理论上会覆盖 64 到 95 秒，其中 85 到 95 已经越界。当前页面统一按以下条件过滤：

```js
absoluteIndex = startIndex + sample.index
absoluteIndex < record.sampleCount
```

只有满足条件的样本才参与展示和自动汇总。

## 8. 睡眠样本解析

设备返回 `0x07` 或 `0x17`，Payload 为二进制睡眠样本包。每个样本 4 字节：

| 字节 | 含义 |
| --- | --- |
| `Byte0` | bit6~0 为体动数据 |
| `Byte1` | bit7~4 为血氧高 4 位，bit3~0 为心率高 4 位 |
| `Byte2` | 血氧低 8 位 |
| `Byte3` | 心率低 8 位 |

解析逻辑：

```js
moving = Byte0 & 0x7F
spo2Raw = (Byte1 & 0xF0) * 16 + Byte2
hrRaw = (Byte1 & 0x0F) * 256 + Byte3

spo2 = spo2Raw / 10
hr = (hrRaw / 1024) * 200
```

`体动 moving` 不是步数，而是当前样本周期内的体动强度原始值。值越大通常代表该秒动作或扰动越明显。

## 9. 清除睡眠记录

点击：`清除记录`

发送：

```text
Command_Code = 0x08
Payload_Length = 0
```

期望反馈：

```text
&OK&
```

建议确认自动读取或手动读取完成后再清除记录。

## 10. 断开与蓝牙缓存处理

当前版本采用更稳的策略：主动断开时会重置蓝牙适配器运行态。

```js
await d1Ble.disconnect()
```

内部执行：

```text
停止扫描
关闭 BLE 连接
关闭 BluetoothAdapter
清空 D1Ble 运行态
等待 800ms
```

这样可以规避清除记录、异常断开后系统 BLE/GATT 缓存导致再次连接时出现：

```text
writeBLECharacteristicValue:fail property not support
```

如果写入时遇到 `property not support`、`not connected`、`10006/10007/10008` 等底层 BLE 异常，当前代码也会自动重置适配器运行态。

## 11. 日志怎么看

发送日志：

```text
已写入数据
```

只表示 App 已经把数据写到 BLE 特征，不代表设备已经返回。

真正收到设备反馈时会看到：

```text
触发监听：onBLECharacteristicValueChange
RX 接收并解析协议帧
```

控制台还会输出开发日志：

```text
[D1 BLE RX] 0x06 睡眠记录列表 MID=8
```

其中包含：

| 字段 | 说明 |
| --- | --- |
| `raw` | 原始 hex、bytes、byteLength |
| `structure` | 按协议拆开的帧头、消息号、命令、长度、Payload、帧尾 |
| `readableJson` | 页面可读展示数据 |
| `parsedData` | 结构化业务数据，如 records、samples |

## 12. 推荐完整执行顺序

```text
开始扫描
选择 TYSM_ 设备
连接选中设备
等待自动接入完成
实时状态
记录列表
自动读取睡眠数据
必要时切到手动读取核对分段
确认数据同步完成
清除记录
断开
```

如果断开后重新连接，建议重新扫描后再选择设备连接。

