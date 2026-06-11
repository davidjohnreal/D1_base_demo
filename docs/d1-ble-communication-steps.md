# D1 BLE 连接后通信步骤

本文档只描述 BLE 已连接、串口服务已选中后的协议通信步骤。页面 UI 操作请看其他调试文档。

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
| `Payload_Length` | 1 字节 | 普通命令里表示 Payload 字节数 |
| `Payload` | N 字节 | ASCII 或二进制 |
| 帧尾 | 2 字节 | 固定 `5D 55`，ASCII 是 `]U` |

当前代码中 `Message_ID` 从 `0` 开始自增：

```js
nextMessageId() {
  const id = this.messageId
  this.messageId = (this.messageId + 1) & 0xffff
  return id
}
```

`Message_ID` 拆成 2 字节：

```js
[(messageId >> 8) & 0xff, messageId & 0xff]
```

Payload 如果是字符串，会按 ASCII 字节写入：

```js
stringToBytes(payload)
```

## 1. 简单设备身份验证

目的：确认当前 BLE 设备是否为天愈 D1 指环。

代码入口：

```js
d1Ble.verifyDevice()
```

发送命令：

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
| `Message_ID` | 与 TX 相同 |
| `Command_Code` | `0x01` |
| `Payload` | 包含 `This is Tianyu sleepingMonitor...` |

RX 示例：

```text
55 5B 00 00 01 24
54 68 69 73 20 69 73 20 54 69 61 6E 79 75 ...
5D 55
```

可读结果：

```json
{
  "title": "简单身份验证反馈",
  "result": "是天愈 D1 设备",
  "payloadText": "This is Tianyu sleepingMonitorV0.00"
}
```

## 2. APP 身份验证

目的：让 D1 指环验证 App 合法性。

代码入口：

```js
d1Ble.verifyApp()
```

当前实现对齐硬件 Android demo：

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

也就是 12 字节明文和密钥 `Ha909096` 循环异或，然后转成 24 个 HEX 字符。

发送命令：

```js
sendCommand(0x02, encryptedText)
```

TX 字段：

| 字段 | 值 |
| --- | --- |
| `Message_ID` | 当前自增值，例如 `0x0001` |
| `Command_Code` | `0x02` |
| `Payload_Length` | `0x18`，十进制 24 |
| `Payload` | 24 字节 ASCII HEX 密文 |

TX 示例结构：

```text
55 5B
00 01
02
18
37 38 35 31 30 39 ...
5D 55
```

注意：Payload 里的 `37 38 35...` 是 ASCII 字符，不是二进制 HEX 原值。

期望 RX：

```text
&AOK&
```

或：

```text
&NOK&
```

可读结果：

```json
{
  "title": "APP 身份验证反馈",
  "result": "认证通过",
  "payloadText": "&AOK&"
}
```

## 3. RTC 时间同步

目的：将手机当前日期时间同步给 D1 指环。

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

Payload 总长度：

```text
10 + 1 + 5 = 16 字节，即 0x10
```

TX 字段：

| 字段 | 值 |
| --- | --- |
| `Message_ID` | 当前自增值 |
| `Command_Code` | `0x15` |
| `Payload_Length` | `0x10` |
| `Payload` | 例如 `1780588800,34567` |

TX 示例结构：

```text
55 5B
00 02
15
10
31 37 38 30 35 38 38 38 30 30 2C 33 34 35 36 37
5D 55
```

期望 RX：

```text
&AOK&
```

可读结果：

```json
{
  "title": "RTC 时间同步反馈",
  "result": "同步成功",
  "payloadText": "&AOK&"
}
```

## 4. 获取设备状态

目的：读取 D1 指环当前工作状态。

代码入口：

```js
d1Ble.requestDeviceState()
```

发送命令：

```js
sendCommand(0x03)
```

TX 字段：

| 字段 | 值 |
| --- | --- |
| `Message_ID` | 当前自增值 |
| `Command_Code` | `0x03` |
| `Payload_Length` | `0x00` |
| `Payload` | 无 |

TX 示例：

```text
55 5B 00 03 03 00 5D 55
```

期望 RX Payload：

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

可读结果：

```json
{
  "title": "设备状态反馈",
  "state": "NWAT：工作等待状态",
  "payload": {
    "MSTA": "NWAT"
  },
  "payloadText": "&MSTA=NWAT&"
}
```

## 5. 获取实时状态

目的：手动请求一次当前实时采集状态。

代码入口：

```js
d1Ble.requestRealtimeState()
```

发送命令：

```js
sendCommand(0x13, '1')
```

TX 字段：

| 字段 | 值 |
| --- | --- |
| `Message_ID` | 当前自增值 |
| `Command_Code` | `0x13` |
| `Payload_Length` | `0x01` |
| `Payload` | ASCII 字符 `'1'`，HEX 为 `31` |

TX 示例：

```text
55 5B 00 04 13 01 31 5D 55
```

期望 RX：

协议文档说明实时状态反馈较特殊：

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

可读结果：

```json
{
  "title": "实时状态反馈",
  "state": "PSAP：预采样状态",
  "values": {
    "spo2": "98.2%",
    "hr": "79.8 bpm"
  },
  "payloadText": "&MSTA=PSAP,SPO2=982,HR=798&"
}
```

## 6. 获取睡眠记录列表

目的：获取设备中已有睡眠记录的列表。

代码入口：

```js
d1Ble.requestRecordList()
```

发送命令：

```js
sendCommand(0x06)
```

TX 字段：

| 字段 | 值 |
| --- | --- |
| `Message_ID` | 当前自增值 |
| `Command_Code` | `0x06` |
| `Payload_Length` | `0x00` |
| `Payload` | 无 |

TX 示例：

```text
55 5B 00 05 06 00 5D 55
```

期望 RX Payload：

无记录：

```text
&STA=UNEXIST&
```

有记录：

```text
&STA=EXIST,0=00087_1780450123&
```

字段说明：

```text
0=00087_1780450123
```

| 字段 | 含义 |
| --- | --- |
| `0` | Record 索引 |
| `00087` | 样本数量，约等于秒数 |
| `1780450123` | 记录开始时间 Unix 秒 |

可读结果：

```json
{
  "title": "睡眠记录列表反馈",
  "result": "存在 1 条记录",
  "records": [
    {
      "record": 0,
      "sampleCount": 87,
      "timestamp": 1780450123,
      "startTimeText": "2026/6/3 09:28:43",
      "recommendedStart": 0,
      "recommendedCount": 32
    }
  ],
  "payloadText": "&STA=EXIST,0=00087_1780450123&"
}
```

实测注意：

部分固件返回 `0x06` 时，长度字段可能是整帧长度，不是 Payload 长度。当前代码会在长度字段不匹配时按帧尾 `5D 55` 兜底解析。

## 7. 读取睡眠数据段

目的：读取某条睡眠记录的一段样本数据。

代码入口：

```js
d1Ble.requestSleepSegment({
  recordIndex,
  startIndex,
  count
})
```

注意：该命令当前按硬件 demo 的特殊格式实现，不带 `Payload_Length` 字段。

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

TX 字段：

| 字段 | 长度 | 说明 |
| --- | --- | --- |
| `Message_ID` | 2 字节 | 当前自增值 |
| `Command_Code` | 1 字节 | `0x17` |
| `Record_index` | 1 字节 | 记录索引，来自记录列表 |
| `Start_index` | 3 字节 | 从第几个样本开始读，大端 |
| `Get_Count` | 1 字节 | 本次读取样本数量，调试阶段建议 `32` |

示例：读取 Record 0，从第 0 条开始读 32 条：

```text
55 5B 00 06 17 00 00 00 00 20 5D 55
```

示例：读取 Record 0，从第 64 条开始读 32 条：

```text
55 5B 00 07 17 00 00 00 40 20 5D 55
```

期望 RX：

硬件 demo 中处理反馈时判断：

```text
Command_Code = 0x07
```

当前代码兼容：

```text
0x07 或 0x17
```

Payload 为二进制睡眠样本包，每个样本 4 字节。

单样本结构：

| 字节 | 含义 |
| --- | --- |
| `Byte0` | bit6~0 为体动数据 |
| `Byte1` | bit7~4 为血氧高 4 位，bit3~0 为心率高 4 位 |
| `Byte2` | 血氧低 8 位 |
| `Byte3` | 心率低 8 位 |

换算逻辑：

```js
moving = Byte0 & 0x7F
spo2Raw = (Byte1 & 0xF0) * 16 + Byte2
hrRaw = (Byte1 & 0x0F) * 256 + Byte3

spo2 = spo2Raw / 10
hr = (hrRaw / 1024) * 200
```

可读结果：

```json
{
  "title": "睡眠数据段反馈",
  "result": "解析到 32 条样本",
  "firstSamples": [
    {
      "index": 0,
      "moving": 12,
      "spo2": 98.2,
      "hr": 78.5
    }
  ]
}
```

当前状态：该步骤仍在和硬件确认中。如果 TX 后没有 RX notify，页面不会展示样本。

## 8. 清除睡眠记录

目的：同步完成后清除设备中的睡眠记录。

代码入口：

```js
d1Ble.clearRecords()
```

发送命令：

```js
sendCommand(0x08)
```

TX 字段：

| 字段 | 值 |
| --- | --- |
| `Message_ID` | 当前自增值 |
| `Command_Code` | `0x08` |
| `Payload_Length` | `0x00` |
| `Payload` | 无 |

TX 示例：

```text
55 5B 00 08 08 00 5D 55
```

期望 RX：

```text
&OK&
```

可读结果：

```json
{
  "title": "清除睡眠记录反馈",
  "result": "清除成功",
  "payloadText": "&OK&"
}
```

注意：建议只在确认数据已同步完成后调用。

## 9. 设备主动关机提示

目的：设备即将关机前主动通知 App。

该命令不是 App 发送，而是设备主动 RX。

RX 字段：

| 字段 | 值 |
| --- | --- |
| `Message_ID` | 通常 `0x0000` |
| `Command_Code` | `0x16` |
| `Payload` | `&D1CLOSE&` |

可读结果：

```json
{
  "title": "设备主动关机提示",
  "result": "D1CLOSE",
  "payloadText": "&D1CLOSE&"
}
```

App 后续应该主动断开 BLE 连接。

## 10. 自动接入推荐顺序

当前自动流程使用以下顺序：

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

发送后等待同 `Command_Code` 的 RX 反馈，避免上一条命令无反馈时继续推进。

后续仍保留手动：

```text
实时状态 0x13
记录列表 0x06
读取睡眠数据段 0x17
清除记录 0x08
```

等 `0x17` 分段读取确认后，可以继续自动化记录同步流程。
