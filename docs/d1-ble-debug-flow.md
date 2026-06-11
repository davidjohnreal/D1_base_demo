# D1 睡眠指环 BLE 调试流程

本文档用于配合首页 `D1 睡眠指环 BLE 调试台` 真机执行。建议每次只点一个按钮，观察日志后再进入下一步。

## 0. 调试准备

1. 使用 HBuilderX 真机运行到 Android/iOS 设备。
2. 打开手机蓝牙。
3. Android 需要允许蓝牙、定位等权限。
4. 确认 D1 指环处于可连接状态，广播名类似 `TYSM_123456789`。
5. 打开首页后先点日志区的 `清空日志`，方便观察本轮结果。

## 1. 初始化蓝牙适配器

点击：`初始化`

期望日志：

```text
已注册监听：onBluetoothDeviceFound
已注册监听：onBLECharacteristicValueChange
已注册监听：onBLEConnectionStateChange
已注册监听：onBluetoothAdapterStateChange
蓝牙适配器已初始化
```

如果平台支持 MTU 监听，还会出现：

```text
已注册监听：onBLEMTUChange
```

常见问题：

- 如果初始化失败，优先检查手机蓝牙是否打开。
- Android 如果一直失败，检查 App 权限是否授权。

## 2. 扫描设备

点击：`开始扫描`

期望日志：

```text
开始扫描 BLE 设备
触发监听：onBluetoothDeviceFound
```

页面下方会出现设备列表。优先选择名称以 `TYSM_` 开头的设备。

如果没有设备：

1. 确认指环没有被其他手机连接。
2. 点击 `停止扫描` 后再点 `开始扫描`。
3. 靠近设备重新扫描。
4. 如果设备名为空，可以根据 RSSI 或 deviceId 临时选择。

## 3. 连接设备

先在设备列表中点选目标设备，再点击：`连接选中设备`

期望日志：

```text
已停止扫描
已连接：TYSM_123456789
触发监听：onBLEConnectionStateChange
```

页面会显示：

- `设备名`
- `设备 UID`

其中 `设备 UID` 来自设备名 `_` 后面的 9 字节内容。APP 身份验证会用到它。

## 4. 发现服务与特征

点击：`发现服务`

期望日志：

```text
已发现服务
```

然后点击：`自动选择串口`

期望日志：

```text
已发现特征值
已自动选择串口服务/特征
```

页面会自动填充：

- `服务 UUID`
- `Write 特征`
- `Notify 特征`

如果自动选择失败：

1. 查看日志中的服务 UUID 和特征 UUID。
2. 找到同时包含 `write` 或 `writeNoResponse` 的特征作为 `Write 特征`。
3. 找到包含 `notify` 或 `indicate` 的特征作为 `Notify 特征`。
4. 手动填入页面输入框。
5. 点击 `应用手动 UUID`。

## 5. 启用 Notify

点击：`启用 notify`

期望日志：

```text
notify 已启用
```

后续只要设备有反馈，就应该看到：

```text
触发监听：onBLECharacteristicValueChange
解析到协议帧
```

如果写命令后没有 notify：

1. 确认 `Notify 特征` 是否选对。
2. 重新点击 `启用 notify`。
3. Android 上 notify 刚启用后立刻写可能不稳定，当前代码已加短延迟；如仍失败，可重新执行本步骤。

## 6. 简单身份验证

点击：`简单身份验证`

发送命令：

```text
Command_Code = 0x01
Payload_Length = 0
```

期望设备反馈 Payload 中包含：

```text
This is Tianyu sleepingMonitor...
```

判断标准：

- Payload 中包含 `Tianyu`，可认为当前 BLE 设备是天愈 D1 指环。

如果没有反馈：

1. 检查 Write/Notify 特征是否选对。
2. 查看日志里的写入 hex 是否出现。
3. 查看是否触发 `onBLECharacteristicValueChange`。

## 7. APP 身份验证

点击：`APP 身份验证`

当前实现已按硬件 demo 的 `WorkingMachine.java` 对齐：

```text
password = Ha909096
设备 UID = 设备名 "_" 后 9 位
认证明文 = 000 + 设备 UID
认证明文长度 = 12 字节
认证密文 = SimpleEncrypt.encryptToHex(认证明文, password)
认证密文长度 = 24 个 HEX 字符
```

发送命令：

```text
Command_Code = 0x02
Payload = 认证密文
```

期望反馈：

```text
&AOK&
```

异常反馈：

```text
&NOK&
```

注意：

- 如果设备名中没有 `_` 后 9 字节 UID，也无法执行 APP 身份验证。
- 文档说明认证失败时设备可能关机，因此调试时先确认密钥正确。

## 8. RTC 时间同步

点击：`同步 RTC`

发送命令：

```text
Command_Code = 0x15
Payload = nowDayBaseUnixSecondsCnt,todayDeltaSecondsCnt
```

Payload 说明：

- `nowDayBaseUnixSecondsCnt`：当天 00:00:00 的 Unix 秒，固定 10 字节 ASCII。
- `todayDeltaSecondsCnt`：当前时间距离当天 00:00:00 的秒数，固定 5 字节 ASCII。

期望反馈：

```text
&AOK&
```

## 9. 读取设备状态

点击：`设备状态`

发送命令：

```text
Command_Code = 0x03
Payload_Length = 0
```

期望反馈格式：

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

## 10. 读取实时状态

点击：`实时状态`

发送命令：

```text
Command_Code = 0x13
Payload = 1
```

注意：该命令反馈比较特殊，协议中说明：

```text
Message_ID = 0xFFFF
Command_Code = 0x30
```

可能反馈：

```text
&MSTA=NWAT&
&MSTA=DCLR&
&MSTA=HSAP&
&MSTA=PSAP,SPO2=XXX,HR=XXX&
&MSTA=PSAP,SPO2=982,HR=798&
```

数值换算：

- `SPO2=982` 表示血氧 `98.2`。
- `HR=798` 表示心率采样值 `79.8`。
- `XXX` 表示当前数据尚未稳定。

## 11. 获取睡眠记录列表

点击：`记录列表`

发送命令：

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
&STA=EXIST,0=XXXXX_XXXXXXXXXX,1=XXXXX_XXXXXXXXXX&
```

字段含义：

```text
n=XXXXX_XXXXXXXXXX
```

- `n`：记录索引，范围 `0~9`。
- `XXXXX`：采集时长，也就是样本总数。
- `XXXXXXXXXX`：记录开始采集时刻，Unix 秒。

## 12. 读取睡眠数据段

先填写：

- `Record`：记录索引，范围 `0~9`。
- `Start`：本次读取开始样本位置。
- `Count`：本次读取样本数量，建议先用 `32`。

点击：`读取数据段`

发送命令：

```text
Command_Code = 0x17
Record_index = 1 字节
Start_index = 3 字节
Get_Count = 1 字节
```

期望反馈：

```text
Command_Code = 0x17 或 0x07
Payload = 二进制睡眠样本包
```

每个样本 4 字节：

```text
Byte0: Bit6~0 体动数据
Byte1: Bit7~4 血氧高 4 位，Bit3~0 心率高 4 位
Byte2: 血氧低 8 位
Byte3: 心率低 8 位
```

当前页面会解析并显示前 12 条样本：

- `体动`
- `血氧`
- `心率`

换算逻辑：

```text
spo2Raw = (Byte1 & 0xF0) * 16 + Byte2
hrRaw = (Byte1 & 0x0F) * 256 + Byte3
moving = Byte0 & 0x7F

spo2 = spo2Raw / 10
hr = (hrRaw / 1024) * 200
```

## 13. 清除睡眠记录

确认数据已经同步完成后，点击：`清除记录`

发送命令：

```text
Command_Code = 0x08
Payload_Length = 0
```

期望反馈：

```text
&OK&
```

注意：

- 文档说明在 `PSAP`、`RSAP`、`HSAP` 等采集相关状态之外调用才会成功。
- 调试阶段不建议过早清除，先确认记录列表和数据段读取都正常。

## 14. 设备主动关机提示

设备可能主动上传：

```text
Command_Code = 0x16
Payload = &D1CLOSE&
```

页面日志会显示：

```text
触发监听：onBLECharacteristicValueChange
解析到协议帧
```

看到该命令后，App 后续应该主动断开 BLE 连接。

## 15. 推荐完整执行顺序

```text
初始化
开始扫描
选择 TYSM_ 设备
连接选中设备
发现服务
自动选择串口
启用 notify
简单身份验证
APP 身份验证
同步 RTC
设备状态
实时状态
记录列表
读取数据段
确认全部数据同步完成
清除记录
断开
```

## 16. 日志怎么看

页面里有两类日志：

```text
TX / 已写入数据
```

表示 App 已经把命令发给设备。例如：

```text
55 5B 00 07 06 00 5D 55
```

含义是：

| 字节 | 含义 |
| --- | --- |
| `55 5B` | 帧头 `U[` |
| `00 07` | Message_ID = 7 |
| `06` | Command_Code = `0x06`，请求睡眠记录列表 |
| `00` | Payload_Length = 0 |
| `5D 55` | 帧尾 `]U` |

这只是“请求记录列表”的发送帧，不是设备返回的记录内容。

发送日志里的两个字段含义：

| 字段 | 含义 |
| --- | --- |
| `frameHex` | 同一帧数据的十六进制显示，便于和协议文档、硬件日志对照 |
| `frame` | 同一帧数据的十进制数组，实际每个数字都是一个字节 |

例如：

```text
frameHex = 55 5B 00 01 02 18 ...
frame = [85, 91, 0, 1, 2, 24, ...]
```

两者表示的是同一份数据：

```text
85 = 0x55
91 = 0x5B
24 = 0x18
```

真正的设备反馈会显示：

```text
RX 接收并解析协议帧
```

并且会更新页面的 `最近解析结果`。

APP 身份验证命令总长度是 32 字节：

```text
2字节帧头 + 2字节消息号 + 1字节命令 + 1字节长度 + 24字节Payload + 2字节帧尾 = 32
```

安卓 demo 是一次性写入这 32 字节。当前 uniapp 版本也按整帧写入，并会在连接后尽量申请 `MTU=512`。

注意：当前实测固件的部分反馈里，长度字段可能是“整帧长度”，而不是文档描述的 Payload 长度。例如 `0x06` 记录列表反馈里长度字段可能为 `0x26`，实际 Payload 是帧尾 `]U` 前面的 ASCII 内容。页面已做兼容，会按帧尾兜底解析。

## 17. Record / Start / Count 怎么用

先点击 `记录列表`，等待设备返回 `0x06` 的 RX 反馈。

如果设备返回：

```text
&STA=EXIST,0=28800_1764700800,1=12000_1764787200&
```

页面会解析成可点击记录：

```text
Record 0：28800 秒，从 1764700800 开始
Record 1：12000 秒，从 1764787200 开始
```

读取数据段时：

| 参数 | 含义 | 第一次建议 |
| --- | --- | --- |
| `Record` | 要读取第几条记录，来自记录列表里的编号 | 点击记录自动填 |
| `Start` | 从这条记录的第几个样本开始读 | `0` |
| `Count` | 本次读取多少条样本 | `32` |

举例：

```text
Record = 0
Start = 0
Count = 32
```

表示读取第 0 条睡眠记录，从第 0 秒开始，读取 32 条样本。

读完后如果还要继续：

```text
Record = 0
Start = 32
Count = 32
```

再下一次：

```text
Record = 0
Start = 64
Count = 32
```

如此循环，直到 `Start >= 记录总长度`。

为了和安卓 demo 保持一致，调试阶段建议每次都先用 `Count=32`，包括最后一段。设备如果到达记录结尾，可能会返回不足 32 条有效样本或用结束标记补齐。

点击 `读取数据段` 后，如果日志里只有：

```text
已写入数据
完成：读取睡眠数据段 0x17
```

但没有：

```text
触发监听：onBLECharacteristicValueChange
RX 接收并解析协议帧
```

说明 App 只是发出了读取请求，设备还没有通过 notify 返回数据段，此时页面不会展示样本。

## 18. 调试记录模板

每次真机调试建议记录以下信息：

```text
手机型号：
系统版本：
运行平台：Android / iOS
设备名：
设备 UID：
Service UUID：
Write Characteristic UUID：
Notify Characteristic UUID：
简单身份验证结果：
APP 身份验证结果：
设备状态 MSTA：
记录列表结果：
0x17 是否可读取：
异常日志：
```

## 19. 当前待确认点

以下内容需要通过真机日志继续确认：

1. 串口服务 UUID 和特征 UUID 是否固定。
2. `Message_ID` 的端序是否与设备完全一致；当前实现默认大端。
3. `0x17` 读取命令是否确实没有 `Payload_Length` 字段；当前按协议表的特殊格式实现。
4. 是否继续沿用 demo 固定密钥 `Ha909096`。
5. 单次写入是否需要调整分包间隔或 MTU。
