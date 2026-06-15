const FRAME_HEAD = [0x55, 0x5b] // U[
const FRAME_TAIL = [0x5d, 0x55] // ]U
const DEFAULT_WRITE_CHUNK_SIZE = 128
const BLE_SETTLE_DELAY_MS = 500
const BLE_WRITE_GAP_MS = 500
const BLE_ADAPTER_RESET_DELAY_MS = 800
const APP_AUTH_UID_LENGTH = 9
const APP_AUTH_PREFIX = '000'
const APP_AUTH_PASSWORD = 'Ha909096'

function uniCall(name, options = {}) {
	return new Promise((resolve, reject) => {
		uni[name]({
			...options,
			success: resolve,
			fail: reject
		})
	})
}

function sleep(ms) {
	return new Promise(resolve => setTimeout(resolve, ms))
}

function toHex(value, pad = 2) {
	return Number(value).toString(16).toUpperCase().padStart(pad, '0')
}

function bytesToHex(bytes) {
	return Array.from(bytes).map(item => toHex(item)).join(' ')
}

function stringToBytes(text) {
	const bytes = []
	for (let i = 0; i < text.length; i += 1) {
		bytes.push(text.charCodeAt(i) & 0xff)
	}
	return bytes
}

function bytesToString(bytes) {
	return Array.from(bytes).map(item => String.fromCharCode(item)).join('')
}

function bytesToArrayBuffer(bytes) {
	return new Uint8Array(bytes).buffer
}

function normalizeUuid(uuid) {
	return String(uuid || '').toUpperCase()
}

function isBleRuntimeError(error) {
	const message = String(error?.errMsg || error?.message || error || '')
	return [
		'property not support',
		'not connected',
		'connection',
		'10006',
		'10007',
		'10008'
	].some(keyword => message.includes(keyword))
}

function commandName(commandCode) {
	const names = {
		0x01: '简单身份验证',
		0x02: 'APP 身份验证',
		0x03: '设备状态',
		0x06: '睡眠记录列表',
		0x07: '睡眠数据段反馈',
		0x08: '清除睡眠记录',
		0x13: '实时状态',
		0x15: 'RTC 时间同步',
		0x16: '设备关机提示',
		0x17: '读取睡眠数据段',
		0x30: '实时状态反馈'
	}
	return names[commandCode] || '未知命令'
}

function parseAmpPayload(payloadText) {
	if (!payloadText || payloadText[0] !== '&' || payloadText[payloadText.length - 1] !== '&') {
		return {}
	}
	const inner = payloadText.slice(1, -1)
	if (!inner.includes('=')) {
		return { value: inner }
	}
	return inner.split(',').reduce((result, part) => {
		const index = part.indexOf('=')
		if (index > -1) {
			result[part.slice(0, index)] = part.slice(index + 1)
		}
		return result
	}, {})
}

function parseRecordList(payload) {
	if (!payload || payload.STA !== 'EXIST') return []
	return Object.keys(payload)
		.filter(key => /^\d+$/.test(key))
		.sort((a, b) => Number(a) - Number(b))
		.map(key => {
			const [lengthText, timestampText] = String(payload[key] || '').split('_')
			const sampleCount = Number(lengthText)
			const timestamp = Number(timestampText)
			const startTime = Number.isFinite(timestamp) ? new Date(timestamp * 1000) : null
			return {
				record: Number(key),
				sampleCount,
				timestamp,
				startTimeText: startTime ? startTime.toLocaleString() : '',
				recommendedStart: 0,
				recommendedCount: 32
			}
		})
}

class D1Ble {
	constructor() {
		this.resetRuntime()
		this.messageId = 0
		this.endian = 'big'
		this.writeChunkSize = DEFAULT_WRITE_CHUNK_SIZE
		this.listeners = new Map()
		this.waiters = []
		this.writeQueue = Promise.resolve()
		this.boundDeviceFound = false
		this.boundNotify = false
		this.boundConnectionState = false
		this.boundAdapterState = false
		this.boundMtuChange = false
	}

	resetRuntime() {
		this.rejectWaiters('蓝牙运行态已重置')
		this.adapterOpened = false
		this.scanning = false
		this.deviceId = ''
		this.deviceName = ''
		this.deviceUid = ''
		this.serviceId = ''
		this.writeCharacteristicId = ''
		this.notifyCharacteristicId = ''
		this.devices = []
		this.services = []
		this.characteristics = []
		this.receiveBuffer = []
		this.lastSleepSegmentRequest = null
	}

	rejectWaiters(message) {
		if (!this.waiters || !this.waiters.length) return
		this.waiters.forEach(waiter => {
			clearTimeout(waiter.timer)
			waiter.reject(new Error(message))
		})
		this.waiters = []
	}

	on(event, handler) {
		if (!this.listeners.has(event)) {
			this.listeners.set(event, new Set())
		}
		this.listeners.get(event).add(handler)
		return () => this.off(event, handler)
	}

	off(event, handler) {
		if (this.listeners.has(event)) {
			this.listeners.get(event).delete(handler)
		}
	}

	emit(event, payload) {
		const handlers = this.listeners.get(event)
		if (!handlers) return
		handlers.forEach(handler => handler(payload))
	}

	log(message, detail = null) {
		this.emit('log', {
			time: new Date().toLocaleTimeString(),
			message,
			detail
		})
	}

	nextMessageId() {
		const id = this.messageId
		this.messageId = (this.messageId + 1) & 0xffff
		return id
	}

	async initAdapter() {
		await uniCall('openBluetoothAdapter')
		this.adapterOpened = true
		this.bindDeviceFound()
		this.bindNotify()
		this.bindConnectionState()
		this.bindAdapterState()
		this.bindMtuChange()
		this.log('蓝牙适配器已初始化')
		return true
	}

	async closeAdapter() {
		await this.resetAdapterRuntime('蓝牙适配器已关闭')
	}

	bindDeviceFound() {
		if (this.boundDeviceFound) return
		this.boundDeviceFound = true
		this.log('已注册监听：onBluetoothDeviceFound')
		uni.onBluetoothDeviceFound(result => {
			const found = result.devices || []
			this.log('触发监听：onBluetoothDeviceFound', {
				count: found.length,
				devices: found.map(device => ({
					name: device.name || device.localName || '',
					deviceId: device.deviceId,
					RSSI: device.RSSI
				}))
			})
			found.forEach(device => this.upsertDevice(device))
		})
	}

	bindNotify() {
		if (this.boundNotify) return
		this.boundNotify = true
		this.log('已注册监听：onBLECharacteristicValueChange')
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
	}

	bindConnectionState() {
		if (this.boundConnectionState) return
		this.boundConnectionState = true
		this.log('已注册监听：onBLEConnectionStateChange')
		uni.onBLEConnectionStateChange(result => {
			this.log('触发监听：onBLEConnectionStateChange', result)
			if (!result.connected) {
				this.resetConnectionRuntime()
			}
			this.emit('connection', result)
		})
	}

	bindAdapterState() {
		if (this.boundAdapterState || typeof uni.onBluetoothAdapterStateChange !== 'function') return
		this.boundAdapterState = true
		this.log('已注册监听：onBluetoothAdapterStateChange')
		uni.onBluetoothAdapterStateChange(result => {
			this.scanning = Boolean(result.discovering)
			this.adapterOpened = Boolean(result.available)
			this.log('触发监听：onBluetoothAdapterStateChange', result)
			this.emit('adapterState', result)
		})
	}

	bindMtuChange() {
		if (this.boundMtuChange || typeof uni.onBLEMTUChange !== 'function') return
		this.boundMtuChange = true
		this.log('已注册监听：onBLEMTUChange')
		uni.onBLEMTUChange(result => {
			this.log('触发监听：onBLEMTUChange', result)
			this.emit('mtu', result)
		})
	}

	upsertDevice(device) {
		const deviceId = device.deviceId
		if (!deviceId) return
		const name = device.name || device.localName || ''
		const existing = this.devices.find(item => item.deviceId === deviceId)
		const next = { ...existing, ...device, name }
		if (existing) {
			Object.assign(existing, next)
		} else {
			this.devices.push(next)
		}
		this.emit('devices', this.devices.slice())
	}

	async startDiscovery(options = {}) {
		if (!this.adapterOpened) {
			await this.initAdapter()
		}
		this.devices = []
		this.emit('devices', [])
		await uniCall('startBluetoothDevicesDiscovery', {
			allowDuplicatesKey: Boolean(options.allowDuplicatesKey),
			services: options.services || []
		})
		this.scanning = true
		this.log('开始扫描 BLE 设备')
	}

	async stopDiscovery() {
		if (!this.scanning) return
		await uniCall('stopBluetoothDevicesDiscovery')
		this.scanning = false
		this.log('已停止扫描')
	}

	async connect(device) {
		const target = typeof device === 'string' ? this.devices.find(item => item.deviceId === device) : device
		if (!target || !target.deviceId) {
			throw new Error('请选择要连接的设备')
		}
		await this.stopDiscovery().catch(() => {})
		await uniCall('createBLEConnection', { deviceId: target.deviceId })
		this.deviceId = target.deviceId
		this.deviceName = target.name || target.localName || ''
		this.deviceUid = this.extractDeviceUid(this.deviceName)
		this.log(`已连接：${this.deviceName || this.deviceId}`)
		await sleep(BLE_SETTLE_DELAY_MS)
		await this.requestMtu(512).catch(error => {
			this.log('申请 MTU 未完成，继续使用当前 MTU', error.errMsg || error.message || error)
		})
		return target
	}

	async disconnect() {
		await this.resetAdapterRuntime('已断开设备连接，并重置蓝牙适配器')
	}

	async resetAdapterRuntime(reason = '蓝牙适配器运行态已重置') {
		const deviceId = this.deviceId
		await this.stopDiscovery().catch(() => {})
		if (deviceId) {
			await uniCall('closeBLEConnection', { deviceId }).catch(() => {})
		}
		await uniCall('closeBluetoothAdapter').catch(() => {})
		this.resetRuntime()
		this.log(reason)
		await sleep(BLE_ADAPTER_RESET_DELAY_MS)
	}

	resetConnectionRuntime() {
		this.deviceId = ''
		this.deviceName = ''
		this.deviceUid = ''
		this.serviceId = ''
		this.writeCharacteristicId = ''
		this.notifyCharacteristicId = ''
		this.services = []
		this.characteristics = []
		this.receiveBuffer = []
		this.rejectWaiters('设备已断开连接')
	}

	async discoverServices() {
		this.ensureConnected()
		const result = await uniCall('getBLEDeviceServices', { deviceId: this.deviceId })
		this.services = (result.services || []).map(item => ({
			...item,
			uuid: normalizeUuid(item.uuid)
		}))
		this.log('已发现服务', this.services)
		this.emit('services', this.services.slice())
		return this.services
	}

	async discoverCharacteristics(serviceId = this.serviceId) {
		this.ensureConnected()
		if (!serviceId) {
			throw new Error('请选择服务')
		}
		const result = await uniCall('getBLEDeviceCharacteristics', {
			deviceId: this.deviceId,
			serviceId
		})
		this.serviceId = serviceId
		this.characteristics = (result.characteristics || []).map(item => ({
			...item,
			uuid: normalizeUuid(item.uuid)
		}))
		this.autoPickCharacteristics()
		this.log('已发现特征值', this.characteristics)
		this.emit('characteristics', this.characteristics.slice())
		return this.characteristics
	}

	autoPickCharacteristics() {
		const writable = this.characteristics.find(item => item.properties && (item.properties.write || item.properties.writeNoResponse))
		const notify = this.characteristics.find(item => item.properties && (item.properties.notify || item.properties.indicate))
		this.writeCharacteristicId = writable ? writable.uuid : this.writeCharacteristicId
		this.notifyCharacteristicId = notify ? notify.uuid : this.notifyCharacteristicId
	}

	async autoSelectSerialPort() {
		const services = this.services.length ? this.services : await this.discoverServices()
		for (const service of services) {
			await this.discoverCharacteristics(service.uuid)
			if (this.writeCharacteristicId && this.notifyCharacteristicId) {
				this.log('已自动选择串口服务/特征', {
					serviceId: this.serviceId,
					writeCharacteristicId: this.writeCharacteristicId,
					notifyCharacteristicId: this.notifyCharacteristicId
				})
				return {
					serviceId: this.serviceId,
					writeCharacteristicId: this.writeCharacteristicId,
					notifyCharacteristicId: this.notifyCharacteristicId
				}
			}
		}
		throw new Error('未找到同时支持 write 与 notify/indicate 的服务')
	}

	async autoHandshake(device, options = {}) {
		this.log('开始自动接入流程')
		await this.connect(device)
		await this.autoSelectSerialPort()
		await this.enableNotify()
		await this.sendAndWait(0x01, () => this.verifyDevice(), {
			label: '简单身份验证',
			timeout: options.timeout || 5000
		})
		await this.sendAndWait(0x02, () => this.verifyApp(), {
			label: 'APP 身份验证',
			timeout: options.timeout || 5000
		})
		await this.sendAndWait(0x15, () => this.syncRtc(), {
			label: 'RTC 时间同步',
			timeout: options.timeout || 5000
		})
		const stateFrame = await this.sendAndWait(0x03, () => this.requestDeviceState(), {
			label: '获取设备状态',
			timeout: options.timeout || 5000
		})
		this.log('自动接入流程完成', stateFrame.readable)
		return {
			deviceName: this.deviceName,
			deviceUid: this.deviceUid,
			serviceId: this.serviceId,
			writeCharacteristicId: this.writeCharacteristicId,
			notifyCharacteristicId: this.notifyCharacteristicId,
			state: stateFrame.readable
		}
	}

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

	waitForFrame(predicate, timeout = 5000, label = '协议反馈') {
		return new Promise((resolve, reject) => {
			const timer = setTimeout(() => {
				this.waiters = this.waiters.filter(item => item.resolve !== resolve)
				reject(new Error(`${label} 等待反馈超时`))
			}, timeout)
			this.waiters.push({
				predicate,
				resolve,
				reject,
				timer,
				label
			})
		})
	}

	selectPath({ serviceId, writeCharacteristicId, notifyCharacteristicId }) {
		if (serviceId) this.serviceId = serviceId
		if (writeCharacteristicId) this.writeCharacteristicId = writeCharacteristicId
		if (notifyCharacteristicId) this.notifyCharacteristicId = notifyCharacteristicId
		this.log('已手动选择服务/特征', {
			serviceId: this.serviceId,
			writeCharacteristicId: this.writeCharacteristicId,
			notifyCharacteristicId: this.notifyCharacteristicId
		})
	}

	async enableNotify() {
		this.ensureBlePath(true)
		await uniCall('notifyBLECharacteristicValueChange', {
			state: true,
			deviceId: this.deviceId,
			serviceId: this.serviceId,
			characteristicId: this.notifyCharacteristicId
		})
		this.log('notify 已启用')
		await sleep(BLE_SETTLE_DELAY_MS)
	}

	async requestMtu(mtu = 512) {
		if (typeof uni.setBLEMTU !== 'function') {
			this.log('当前平台不支持 setBLEMTU，跳过 MTU 申请')
			return null
		}
		this.ensureConnected()
		const result = await uniCall('setBLEMTU', {
			deviceId: this.deviceId,
			mtu
		})
		this.log('已申请 BLE MTU', { mtu, result })
		return result
	}

	async writeBytes(bytes) {
		this.ensureBlePath(false)
		const chunks = []
		for (let index = 0; index < bytes.length; index += this.writeChunkSize) {
			chunks.push(bytes.slice(index, index + this.writeChunkSize))
		}
		const operation = this.writeQueue.catch(() => {}).then(async () => {
			for (const chunk of chunks) {
				try {
					await uniCall('writeBLECharacteristicValue', {
						deviceId: this.deviceId,
						serviceId: this.serviceId,
						characteristicId: this.writeCharacteristicId,
						value: bytesToArrayBuffer(chunk)
					})
				} catch (error) {
					this.log('写入 BLE 特征失败', error.errMsg || error.message || error)
					if (isBleRuntimeError(error)) {
						await this.resetAdapterRuntime('写入失败，已重置蓝牙适配器运行态')
					}
					throw error
				}
				this.log('已写入数据', bytesToHex(chunk))
				await sleep(BLE_WRITE_GAP_MS)
			}
		})
		this.writeQueue = operation.catch(() => {})
		return operation
	}

	async sendCommand(commandCode, payload = '', options = {}) {
		const messageId = options.messageId ?? this.nextMessageId()
		const payloadBytes = Array.isArray(payload) ? payload : stringToBytes(payload)
		const frame = this.buildFrame(messageId, commandCode, payloadBytes)
		await this.writeBytes(frame)
		return {
			direction: 'TX',
			title: `发送：${commandName(commandCode)}`,
			messageId,
			commandCode,
			commandHex: `0x${toHex(commandCode)}`,
			frameHex: bytesToHex(frame),
			frame
		}
	}

	buildFrame(messageId, commandCode, payloadBytes = []) {
		if (payloadBytes.length > 255) {
			throw new Error('Payload 长度不能超过 255 字节')
		}
		return [
			...FRAME_HEAD,
			...this.messageIdToBytes(messageId),
			commandCode & 0xff,
			payloadBytes.length & 0xff,
			...payloadBytes,
			...FRAME_TAIL
		]
	}

	messageIdToBytes(messageId) {
		return this.endian === 'little'
			? [messageId & 0xff, (messageId >> 8) & 0xff]
			: [(messageId >> 8) & 0xff, messageId & 0xff]
	}

	buildReadSleepSegmentFrame({ recordIndex, startIndex, count, messageId = this.nextMessageId() }) {
		const normalizedRecordIndex = Number(recordIndex) || 0
		const normalizedStartIndex = Number(startIndex) || 0
		const normalizedCount = Number(count) || 32
		const frame = [
			...FRAME_HEAD,
			...this.messageIdToBytes(messageId),
			0x17,
			normalizedRecordIndex & 0xff,
			(normalizedStartIndex >> 16) & 0xff,
			(normalizedStartIndex >> 8) & 0xff,
			normalizedStartIndex & 0xff,
			normalizedCount & 0xff,
			...FRAME_TAIL
		]
		return {
			messageId,
			commandCode: 0x17,
			recordIndex: normalizedRecordIndex,
			startIndex: normalizedStartIndex,
			count: normalizedCount,
			frame
		}
	}

	buildLegacySleepSegmentFrame({ startIndex, count, messageId = this.nextMessageId() }) {
		const normalizedStartIndex = Number(startIndex) || 0
		const normalizedCount = Number(count) || 32
		const frame = [
			...FRAME_HEAD,
			...this.messageIdToBytes(messageId),
			0x07,
			(normalizedStartIndex >> 16) & 0xff,
			(normalizedStartIndex >> 8) & 0xff,
			normalizedStartIndex & 0xff,
			normalizedCount & 0xff,
			...FRAME_TAIL
		]
		return {
			messageId,
			commandCode: 0x07,
			startIndex: normalizedStartIndex,
			count: normalizedCount,
			frame
		}
	}

	async verifyDevice() {
		return this.sendCommand(0x01)
	}

	async verifyApp() {
		if (!this.deviceUid) {
			throw new Error('设备名中没有解析到 9 字节 UID，例如 TYSM_123456789')
		}
		const plainText = `${APP_AUTH_PREFIX}${this.deviceUid}`
		const encryptedText = this.encryptToHex(plainText, APP_AUTH_PASSWORD)
		this.log('APP 身份验证参数', {
			deviceUid: this.deviceUid,
			plainText,
			password: APP_AUTH_PASSWORD,
			encryptedText,
			payloadLength: encryptedText.length,
			expectedFrameLength: 32
		})
		return this.sendCommand(0x02, encryptedText)
	}

	async syncRtc(date = new Date()) {
		const start = new Date(date)
		start.setHours(0, 0, 0, 0)
		const dayBase = Math.floor(start.getTime() / 1000).toString().padStart(10, '0')
		const delta = Math.floor((date.getTime() - start.getTime()) / 1000).toString().padStart(5, '0')
		return this.sendCommand(0x15, `${dayBase},${delta}`)
	}

	async requestDeviceState() {
		return this.sendCommand(0x03)
	}

	async requestRealtimeState() {
		return this.sendCommand(0x13, '1')
	}

	async requestRecordList() {
		return this.sendCommand(0x06)
	}

	async requestRecordListAndroidStyle() {
		const messageId = this.nextMessageId()
		const frame = [
			...FRAME_HEAD,
			...this.messageIdToBytes(messageId),
			0x06,
			0x01,
			...FRAME_TAIL
		]
		await this.writeBytes(frame)
		return {
			direction: 'TX',
			title: `发送：${commandName(0x06)}（Android demo 格式）`,
			messageId,
			commandCode: 0x06,
			commandHex: '0x06',
			frameHex: bytesToHex(frame),
			frame
		}
	}

	async requestSleepSegment(options) {
		const command = this.buildReadSleepSegmentFrame(options)
		this.lastSleepSegmentRequest = {
			commandCode: command.commandCode,
			recordIndex: command.recordIndex,
			startIndex: command.startIndex,
			count: command.count
		}
		await this.writeBytes(command.frame)
		return {
			...command,
			direction: 'TX',
			title: `发送：${commandName(command.commandCode)}`,
			commandHex: `0x${toHex(command.commandCode)}`,
			frameHex: bytesToHex(command.frame)
		}
	}

	async requestLegacySleepSegment(options) {
		const command = this.buildLegacySleepSegmentFrame(options)
		this.lastSleepSegmentRequest = {
			commandCode: command.commandCode,
			startIndex: command.startIndex,
			count: command.count
		}
		await this.writeBytes(command.frame)
		return {
			...command,
			direction: 'TX',
			title: `发送：${commandName(command.commandCode)}（旧版无 Record）`,
			commandHex: `0x${toHex(command.commandCode)}`,
			frameHex: bytesToHex(command.frame)
		}
	}

	async requestSleepSegmentAndWait(options, waitOptions = {}) {
		const timeout = waitOptions.timeout || 3500
		const retries = waitOptions.retries ?? 2
		let lastError = null
		for (let attempt = 0; attempt <= retries; attempt += 1) {
			const waitPromise = this.waitForFrame(frame => frame.commandCode === 0x07 || frame.commandCode === 0x17, timeout, '睡眠数据段反馈')
			const tx = await this.requestSleepSegment(options)
			this.log('睡眠数据段读取请求已发送', {
				attempt: attempt + 1,
				totalAttempts: retries + 1,
				recordIndex: tx.recordIndex,
				startIndex: tx.startIndex,
				count: tx.count,
				frameHex: tx.frameHex
			})
			try {
				const frame = await waitPromise
				return { tx, frame }
			} catch (error) {
				lastError = error
				this.log('睡眠数据段读取等待超时，准备按 Android demo 节奏重试', {
					attempt: attempt + 1,
					totalAttempts: retries + 1,
					error: error.message || error
				})
				await sleep(BLE_SETTLE_DELAY_MS)
			}
		}
		throw lastError || new Error('睡眠数据段读取超时')
	}

	async clearRecords() {
		return this.sendCommand(0x08)
	}

	encryptToHex(data, password) {
		const targetLength = APP_AUTH_PREFIX.length + APP_AUTH_UID_LENGTH
		if (data.length !== targetLength) {
			throw new Error(`APP 身份验证明文必须为 ${targetLength} 字节`)
		}
		const output = []
		for (let i = 0; i < data.length; i += 1) {
			const code = data.charCodeAt(i) ^ password.charCodeAt(i % password.length)
			output.push(toHex(code & 0xff))
		}
		return output.join('')
	}

	extractDeviceUid(name) {
		const match = String(name || '').match(/_([A-Za-z0-9]{9})/)
		return match ? match[1] : ''
	}

	pushIncoming(bytes) {
		this.receiveBuffer.push(...bytes)
		this.consumeFrames()
	}

	consumeFrames() {
		while (this.receiveBuffer.length >= 6) {
			const headIndex = this.receiveBuffer.findIndex((value, index, array) => value === FRAME_HEAD[0] && array[index + 1] === FRAME_HEAD[1])
			if (headIndex < 0) {
				this.receiveBuffer = []
				return
			}
			if (headIndex > 0) {
				this.receiveBuffer.splice(0, headIndex)
			}
			if (this.receiveBuffer.length < 6) return
			const lengthField = this.receiveBuffer[5]
			const commandCode = this.receiveBuffer[4]
			const expectedTotalLength = 2 + 2 + 1 + 1 + lengthField + 2
			let totalLength = expectedTotalLength
			const binaryRequestCount = this.lastSleepSegmentRequest?.count || 0
			const binaryTotalLength = 2 + 2 + 1 + 1 + binaryRequestCount * 4 + 2
			if ((commandCode === 0x07 || commandCode === 0x17) &&
				lengthField === 0 &&
				binaryRequestCount > 0 &&
				this.receiveBuffer.length >= binaryTotalLength &&
				this.receiveBuffer[binaryTotalLength - 2] === FRAME_TAIL[0] &&
				this.receiveBuffer[binaryTotalLength - 1] === FRAME_TAIL[1]) {
				totalLength = binaryTotalLength
				this.log('二进制睡眠数据帧长度字段为 0，已按最近一次读取 Count 解析', {
					commandHex: `0x${toHex(commandCode)}`,
					lengthField,
					count: binaryRequestCount,
					actualPayloadLength: binaryRequestCount * 4,
					actualTotalLength: binaryTotalLength
				})
			}
			const expectedTailOk = this.receiveBuffer.length >= expectedTotalLength &&
				this.receiveBuffer[expectedTotalLength - 2] === FRAME_TAIL[0] &&
				this.receiveBuffer[expectedTotalLength - 1] === FRAME_TAIL[1]

			if (totalLength === expectedTotalLength && !expectedTailOk) {
				const tailIndex = this.findFrameTailIndex(this.receiveBuffer, 6)
				if (tailIndex < 0) return
				const fallbackTotalLength = tailIndex + 2
				const canUseTailFallback = commandCode !== 0x07 && commandCode !== 0x17
				if (!canUseTailFallback) return
				totalLength = fallbackTotalLength
				this.log('协议帧长度字段与帧尾位置不一致，已按帧尾解析', {
					commandHex: `0x${toHex(commandCode)}`,
					lengthField,
					expectedTotalLength,
					actualTotalLength: fallbackTotalLength
				})
			}
			const raw = this.receiveBuffer.splice(0, totalLength)
			const frame = this.parseFrame(raw)
			this.log('RX 接收并解析协议帧', frame.readable)
			this.printRxDevLog(frame)
			this.resolveFrameWaiters(frame)
			this.emit('frame', frame)
		}
	}

	printRxDevLog(frame) {
		const logData = {
			raw: {
				hex: frame.rawHex,
				bytes: frame.raw,
				byteLength: frame.raw.length
			},
			structure: {
				head: bytesToHex(frame.raw.slice(0, 2)),
				messageId: frame.messageId,
				commandCode: frame.commandCode,
				commandHex: frame.commandHex,
				commandName: commandName(frame.commandCode),
				lengthField: frame.lengthField,
				payloadLength: frame.payloadLength,
				payloadHex: frame.payloadHex,
				payloadText: frame.payloadText,
				tail: bytesToHex(frame.raw.slice(-2))
			},
			readableJson: frame.readable,
			parsedData: {
				payload: frame.payload,
				records: frame.records,
				samples: frame.samples
			}
		}

		if (typeof console !== 'undefined') {
			if (typeof console.groupCollapsed === 'function') {
				console.groupCollapsed(`[D1 BLE RX] ${frame.commandHex} ${commandName(frame.commandCode)} MID=${frame.messageId}`)
				console.log('raw', logData.raw)
				console.log('structure', logData.structure)
				console.log('readableJson', logData.readableJson)
				console.log('parsedData', logData.parsedData)
				console.groupEnd()
			} else {
				console.log('[D1 BLE RX]', logData)
			}
		}
	}

	resolveFrameWaiters(frame) {
		const matched = []
		this.waiters.forEach(waiter => {
			if (waiter.predicate(frame)) {
				clearTimeout(waiter.timer)
				waiter.resolve(frame)
				matched.push(waiter)
			}
		})
		if (matched.length) {
			this.waiters = this.waiters.filter(waiter => !matched.includes(waiter))
		}
	}

	findFrameTailIndex(bytes, startIndex = 0) {
		for (let index = startIndex; index < bytes.length - 1; index += 1) {
			if (bytes[index] === FRAME_TAIL[0] && bytes[index + 1] === FRAME_TAIL[1]) {
				return index
			}
		}
		return -1
	}

	parseFrame(raw) {
		const messageId = this.endian === 'little'
			? raw[2] | (raw[3] << 8)
			: (raw[2] << 8) | raw[3]
		const commandCode = raw[4]
		const lengthField = raw[5]
		const payloadBytes = raw.slice(6, -2)
		const payloadLength = payloadBytes.length
		const isBinaryPayload = commandCode === 0x17 || commandCode === 0x07
		const payloadText = isBinaryPayload ? '' : bytesToString(payloadBytes)
		const frame = {
			messageId,
			commandCode,
			commandHex: `0x${toHex(commandCode)}`,
			lengthField,
			payloadLength,
			payloadBytes,
			payloadHex: bytesToHex(payloadBytes),
			payloadText,
			payload: parseAmpPayload(payloadText),
			samples: isBinaryPayload ? this.parseSleepSamples(payloadBytes) : [],
			raw,
			rawHex: bytesToHex(raw)
		}
		frame.records = commandCode === 0x06 ? parseRecordList(frame.payload) : []
		frame.readable = this.describeFrame(frame)
		return frame
	}

	describeFrame(frame) {
		const base = {
			direction: 'RX',
			messageId: frame.messageId,
			command: frame.commandHex,
			commandName: commandName(frame.commandCode),
			lengthField: frame.lengthField,
			payloadLength: frame.payloadLength,
			rawHex: frame.rawHex
		}
		switch (frame.commandCode) {
			case 0x01:
				return {
					...base,
					title: '简单身份验证反馈',
					result: frame.payloadText.includes('Tianyu') ? '是天愈 D1 设备' : '未识别到 Tianyu 标识',
					payloadText: frame.payloadText
				}
			case 0x02:
				return {
					...base,
					title: 'APP 身份验证反馈',
					result: frame.payload.value === 'AOK' ? '认证通过' : frame.payload.value === 'NOK' ? '认证失败' : '未知结果',
					payloadText: frame.payloadText
				}
			case 0x03:
			case 0x30:
				return {
					...base,
					title: frame.commandCode === 0x03 ? '设备状态反馈' : '实时状态反馈',
					state: this.describeMachineState(frame.payload.MSTA),
					values: this.describeRealtimeValues(frame.payload),
					payload: frame.payload,
					payloadText: frame.payloadText
				}
			case 0x06:
				return {
					...base,
					title: '睡眠记录列表反馈',
					result: frame.payload.STA === 'EXIST' ? `存在 ${frame.records.length} 条记录` : '没有睡眠记录',
					records: frame.records,
					payload: frame.payload,
					payloadText: frame.payloadText
				}
			case 0x07:
			case 0x17:
				return {
					...base,
					title: '睡眠数据段反馈',
					result: `解析到 ${frame.samples.length} 条样本`,
					firstSamples: frame.samples.slice(0, 5),
					payloadHex: frame.payloadHex
				}
			case 0x08:
				return {
					...base,
					title: '清除睡眠记录反馈',
					result: frame.payload.value === 'OK' ? '清除成功' : '未知结果',
					payloadText: frame.payloadText
				}
			case 0x15:
				return {
					...base,
					title: 'RTC 时间同步反馈',
					result: frame.payload.value === 'AOK' ? '同步成功' : '未知结果',
					payloadText: frame.payloadText
				}
			case 0x16:
				return {
					...base,
					title: '设备主动关机提示',
					result: frame.payload.value || frame.payloadText,
					payloadText: frame.payloadText
				}
			default:
				return {
					...base,
					title: '未知协议反馈',
					payload: frame.payload,
					payloadText: frame.payloadText,
					payloadHex: frame.payloadHex
				}
		}
	}

	describeMachineState(state) {
		const map = {
			DSYN: '等待睡眠数据同步',
			DCLR: '睡眠数据清除中',
			NWAT: '工作等待状态',
			PSAP: '预采样状态',
			RSAP: '真采样状态',
			HSAP: '暂停采样状态'
		}
		return state ? `${state}：${map[state] || '未知状态'}` : ''
	}

	describeRealtimeValues(payload) {
		const result = {}
		if (payload.SPO2) {
			result.spo2 = payload.SPO2 === 'XXX' ? '血氧未稳定' : `${(Number(payload.SPO2) / 10).toFixed(1)}%`
		}
		if (payload.HR) {
			result.hr = payload.HR === 'XXX' ? '心率未稳定' : `${(Number(payload.HR) / 10).toFixed(1)} bpm`
		}
		return result
	}

	parseSleepSamples(bytes) {
		const samples = []
		for (let index = 0; index + 3 < bytes.length; index += 4) {
			const moving = bytes[index] & 0x7f
			const spo2Raw = (bytes[index + 1] & 0xf0) * 16 + bytes[index + 2]
			const hrRaw = (bytes[index + 1] & 0x0f) * 256 + bytes[index + 3]
			samples.push({
				index: index / 4,
				moving,
				spo2: spo2Raw / 10,
				hr: (hrRaw / 1024) * 200
			})
		}
		return samples
	}

	ensureConnected() {
		if (!this.deviceId) {
			throw new Error('请先连接 BLE 设备')
		}
	}

	ensureBlePath(requireNotify) {
		this.ensureConnected()
		if (!this.serviceId) {
			throw new Error('请先选择服务')
		}
		if (!this.writeCharacteristicId && !requireNotify) {
			throw new Error('请先选择 write 特征值')
		}
		if (!this.notifyCharacteristicId && requireNotify) {
			throw new Error('请先选择 notify 特征值')
		}
	}
}

const d1Ble = new D1Ble()

export default d1Ble
export {
	bytesToHex,
	bytesToString,
	stringToBytes
}
