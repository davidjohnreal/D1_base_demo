# D1 BLE 连接后通信步骤

本文档描述当前代码里的协议通信细节。页面自动连接、服务发现和 notify 说明见 `d1-ble-auto-handshake.md`。

## 0. 通用帧格式

普通命令帧格式：

```text
U[ Message_ID Command_Code Payload_Length Payload ]U
```

按字节表示：

```text
55 5B
Message_ID_H Message_ID_L
Command_Code
Payload_Length
Payload...
5D 55
```

字段说明：

| 字段 | 长度 | 说明 |
| --- | --- | --- |
| 帧头 | 2 字节 | 固定 `55 5B`，ASCII 是 `U[` |
| `Message_ID` | 2 字节 | App 侧自增消息号，当前代码默认大端，高字节在前 |
| `Command_Code` | 1 字节 | 命令码 |
| `Payload_Length` | 1 字节 | 普通命令中表示 Payload 字节数 |
| `Payload` | N 字节 | ASCII 或二进制 |
| 帧尾 | 2 字节 | 固定 `5D 55`，ASCII 是 `]U` |

当前代码：

```js
nextMessageId() {
  const id = this.messageId
  this.messageId = (this.messageId + 1) & 0xffff
  return id
}
```

`Message_ID` 默认大端拆字节：

```js
[(messageId >> 8) & 0xff, messageId & 0xff]
```

字符串 Payload 会按 ASCII 字节写入：

```js
stringToBytes(payload)
```

## 1. 简单设备身份验证

目的：确认当前 BLE 设备是否为天愈 D1 指环。

代码入口：

```js
d1Ble.verifyDevice()
```

发送：

```js
sendCommand(0x01)
```

TX 字段：

| 字段 | 值 |
| --- | --- |
| `Message_ID` | 当前自增值，例如 `0x0000` |
| `Command_Code` | `0x01` |
| `Payload_Length` | `0x00` |
| `Payload` | 无 |

TX 示例：

```text
55 5B 00 00 01 00 5D 55
```

期望 RX：

| 字段 | 值 |
| --- | --- |
| `Message_ID` | 通常与 TX 相同 |
| `Command_Code` | `0x01` |
| `Payload` | 包含 `This is Tianyu sleepingMonitor...` |

可读结果：

```json
{
  "title": "简单身份验证反馈",
  "result": "是天愈 D1 设备",
  "payloadText": "This is Tianyu sleepingMonitorV0.00"
}
```

## 2. APP 身份验证

目的：让设备验证 App 合法性。

代码入口：

```js
d1Ble.verifyApp()
```

当前常量：

```js
const APP_AUTH_UID_LENGTH = 9
const APP_AUTH_PREFIX = '000'
const APP_AUTH_PASSWORD = 'Ha909096'
```

明文生成：

```text
设备名：TYSM_123456789
设备 UID：123456789
认证明文：000123456789
```

加密算法：

```js
for (let i = 0; i < data.length; i += 1) {
  const code = data.charCodeAt(i) ^ password.charCodeAt(i % password.length)
  output.push(toHex(code & 0xff))
}
```

说明：

- 明文长度为 12 字节。
- 密钥 `Ha909096` 循环使用。
- 每个异或结果转为 2 位 HEX 字符。
- 最终 Payload 是 24 字节 ASCII HEX 字符串。

发送：

```js
sendCommand(0x02, encryptedText)
```

TX 字段：

| 字段 | 值 |
| --- | --- |
| `Message_ID` | 当前自增值 |
| `Command_Code` | `0x02` |
| `Payload_Length` | `0x18`，十进制 24 |
| `Payload` | 24 字节 ASCII HEX 密文 |

TX 结构：

```text
55 5B
Message_ID_H Message_ID_L
02
18
24字节ASCII HEX
5D 55
```

期望 RX：

```text
&AOK&
```

或：

```text
&NOK&
```

## 3. RTC 时间同步

目的：将手机当前日期时间同步给设备。

代码入口：

```js
d1Ble.syncRtc()
```

Payload 生成：

```js
const start = new Date(date)
start.setHours(0, 0, 0, 0)
const dayBase = Math.floor(start.getTime() / 1000).toString().padStart(10, '0')
const delta = Math.floor((date.getTime() - start.getTime()) / 1000).toString().padStart(5, '0')
payload = `${dayBase},${delta}`
```

Payload 格式：

```text
nowDayBaseUnixSecondsCnt,todayDeltaSecondsCnt
```

字段说明：

| 字段 | 长度 | 说明 |
| --- | --- | --- |
| `nowDayBaseUnixSecondsCnt` | 10 字节 ASCII | 当天 00:00:00 的 Unix 秒 |
| `,` | 1 字节 ASCII | 分隔符 |
| `todayDeltaSecondsCnt` | 5 字节 ASCII | 当前时刻距离当天 00:00:00 的秒数 |

发送：

| 字段 | 值 |
| --- | --- |
| `Command_Code` | `0x15` |
| `Payload_Length` | `0x10` |
| `Payload` | 例如 `1780588800,34567` |

期望 RX：

```text
&AOK&
```

## 4. 获取设备状态

代码入口：

```js
d1Ble.requestDeviceState()
```

发送：

```js
sendCommand(0x03)
```

TX 字段：

| 字段 | 值 |
| --- | --- |
| `Command_Code` | `0x03` |
| `Payload_Length` | `0x00` |
| `Payload` | 无 |

期望 RX：

```text
&MSTA=XXXX&
```

状态表：

| `MSTA` | 可读含义 |
| --- | --- |
| `DSYN` | 等待睡眠数据同步 |
| `DCLR` | 睡眠数据清除中 |
| `NWAT` | 工作等待状态 |
| `PSAP` | 预采样状态 |
| `RSAP` | 真采样状态 |
| `HSAP` | 暂停采样状态 |

## 5. 获取实时状态

代码入口：

```js
d1Ble.requestRealtimeState()
```

发送：

```js
sendCommand(0x13, '1')
```

TX 字段：

| 字段 | 值 |
| --- | --- |
| `Command_Code` | `0x13` |
| `Payload_Length` | `0x01` |
| `Payload` | ASCII 字符 `'1'`，HEX 为 `31` |

实时状态反馈较特殊：

| 字段 | 值 |
| --- | --- |
| `Message_ID` | `0xFFFF` |
| `Command_Code` | `0x30` |
| `Payload` | 随状态变化 |

Payload 示例：

```text
&MSTA=NWAT&
&MSTA=PSAP,SPO2=982,HR=798&
&MSTA=PSAP,SPO2=XXX,HR=XXX&
```

可读换算：

| 字段 | 原始值 | 可读值 |
| --- | --- | --- |
| `SPO2=982` | 982 | `98.2%` |
| `HR=798` | 798 | `79.8 bpm` |
| `XXX` | 未稳定 | 未稳定 |

## 6. 获取睡眠记录列表

代码入口：

```js
d1Ble.requestRecordList()
```

发送：

```js
sendCommand(0x06)
```

TX 字段：

| 字段 | 值 |
| --- | --- |
| `Command_Code` | `0x06` |
| `Payload_Length` | `0x00` |
| `Payload` | 无 |

另有 Android demo 格式：

```js
d1Ble.requestRecordListAndroidStyle()
```

该格式发送：

```text
55 5B Message_ID_H Message_ID_L 06 01 5D 55
```

期望 RX：

无记录：

```text
&STA=UNEXIST&
```

有记录：

```text
&STA=EXIST,0=00085_1780450123&
```

解析结果：

```json
{
  "record": 0,
  "sampleCount": 85,
  "timestamp": 1780450123,
  "startTimeText": "2026/6/3 09:28:43",
  "recommendedStart": 0,
  "recommendedCount": 32
}
```

实测兼容：

部分固件返回 `0x06` 时，长度字段可能不是 Payload 长度。当前代码会在普通长度解析失败时，按帧尾 `5D 55` 兜底解析。

## 7. 读取睡眠数据段

代码入口：

```js
d1Ble.requestSleepSegmentAndWait({
  recordIndex,
  startIndex,
  count
})
```

该命令按硬件 demo 的特殊格式实现，不带 `Payload_Length` 字段。

TX 格式：

```text
55 5B
Message_ID_H Message_ID_L
17
Record_index
Start_index_H Start_index_M Start_index_L
Get_Count
5D 55
```

字段说明：

| 字段 | 长度 | 说明 |
| --- | --- | --- |
| `Message_ID` | 2 字节 | 当前自增值，大端 |
| `Command_Code` | 1 字节 | `0x17` |
| `Record_index` | 1 字节 | 记录索引 |
| `Start_index` | 3 字节 | 起始样本序号，大端 |
| `Get_Count` | 1 字节 | 本次读取样本数 |

示例：Record 0，从第 0 条开始读 32 条：

```text
55 5B 00 06 17 00 00 00 00 20 5D 55
```

示例：Record 0，从第 64 条开始读 32 条：

```text
55 5B 00 07 17 00 00 00 40 20 5D 55
```

等待反馈：

```js
this.waitForFrame(frame => frame.commandCode === 0x07 || frame.commandCode === 0x17)
```

即兼容设备返回 `0x07` 或 `0x17`。

### 7.1 二进制长度字段兼容

睡眠数据帧可能出现：

```text
Command_Code = 0x07 或 0x17
Length_Field = 0
Payload = count * 4 字节二进制样本
```

当前代码会结合最近一次读取请求的 `count` 计算真实长度：

```text
2 + 2 + 1 + 1 + count * 4 + 2
```

例如 `count=32`：

```text
2 + 2 + 1 + 1 + 128 + 2 = 136
```

### 7.2 样本结构

每个样本 4 字节：

| 字节 | 含义 |
| --- | --- |
| `Byte0` | bit6~0 为体动数据 |
| `Byte1` | bit7~4 为血氧高 4 位，bit3~0 为心率高 4 位 |
| `Byte2` | 血氧低 8 位 |
| `Byte3` | 心率低 8 位 |

换算：

```js
moving = Byte0 & 0x7F
spo2Raw = (Byte1 & 0xF0) * 16 + Byte2
hrRaw = (Byte1 & 0x0F) * 256 + Byte3

spo2 = spo2Raw / 10
hr = (hrRaw / 1024) * 200
```

`moving` 是体动强度原始值，不是步数。

### 7.3 越界样本过滤

设备可能对越界部分返回默认补充值。页面展示和自动汇总统一过滤：

```js
absoluteIndex = startIndex + sample.index
absoluteIndex < record.sampleCount
```

自动读取最后一段也会使用：

```js
count = Math.min(32, record.sampleCount - startIndex)
```

## 8. 清除睡眠记录

代码入口：

```js
d1Ble.clearRecords()
```

发送：

```js
sendCommand(0x08)
```

TX 字段：

| 字段 | 值 |
| --- | --- |
| `Command_Code` | `0x08` |
| `Payload_Length` | `0x00` |
| `Payload` | 无 |

期望 RX：

```text
&OK&
```

建议只在确认数据已经同步后调用。

## 9. 设备主动关机提示

设备可能主动上报：

```text
Command_Code = 0x16
Payload = &D1CLOSE&
```

App 收到后应主动断开连接。

## 10. 自动接入顺序

当前自动流程：

```text
1. 简单设备身份验证 0x01
2. APP 身份验证 0x02
3. RTC 时间同步 0x15
4. 获取设备状态 0x03
```

每一步都通过：

```js
sendAndWait(commandCode, sender)
```

先注册等待器，再发送命令，收到对应 `Command_Code` 的反馈后才进入下一步。

