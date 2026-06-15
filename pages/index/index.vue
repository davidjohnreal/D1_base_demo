<template>
	<view class="page">
		<view class="header">
			<view>
				<text class="title">D1 睡眠指环 BLE 调试台</text>
				<text class="subtitle">搜索设备后连接，自动完成接入握手；后续数据流程保留手动调试</text>
			</view>
			<view class="status" :class="{ active: connected }">
				<text>{{ connected ? '已连接' : '未连接' }}</text>
			</view>
		</view>

		<view class="section">
			<view class="section-title">1. 搜索蓝牙设备</view>
			<view class="button-row">
				<button size="mini" @click="run('开始扫描', startScan)">开始扫描</button>
				<button size="mini" @click="run('停止扫描', stopScan)">停止扫描</button>
				<button size="mini" @click="run('关闭适配器', closeAdapter)">关闭</button>
			</view>
			<view class="device-list">
				<view
					v-for="device in devices"
					:key="device.deviceId"
					class="device-item"
					:class="{ selected: selectedDeviceId === device.deviceId }"
					@click="selectedDeviceId = device.deviceId"
				>
					<view>
						<text class="device-name">{{ device.name || device.localName || '未命名设备' }}</text>
						<text class="device-id">{{ device.deviceId }}</text>
					</view>
					<text class="rssi">{{ device.RSSI || '--' }} dBm</text>
				</view>
			</view>
		</view>

		<view class="section">
			<view class="section-title">2. 连接并自动接入</view>
			<view class="button-row">
				<button size="mini" type="primary" :disabled="autoConnecting" @click="run('连接并自动接入', connectAndHandshake)">连接选中设备</button>
				<button size="mini" @click="run('断开连接', disconnect)">断开</button>
			</view>
			<view class="flow-list">
				<view class="flow-item" v-for="item in autoFlowSteps" :key="item.key" :class="item.status">
					<text>{{ item.label }}</text>
					<text>{{ statusText(item.status) }}</text>
				</view>
			</view>
			<view class="field">
				<text>设备名</text>
				<input :value="deviceName" disabled />
			</view>
			<view class="field">
				<text>设备 UID</text>
				<input :value="deviceUid" disabled />
			</view>
			<view class="field">
				<text>服务 UUID</text>
				<input v-model="serviceId" placeholder="自动发现后可手动改" />
			</view>
			<view class="field">
				<text>Write 特征</text>
				<input v-model="writeCharacteristicId" placeholder="支持 write/writeNoResponse" />
			</view>
			<view class="field">
				<text>Notify 特征</text>
				<input v-model="notifyCharacteristicId" placeholder="支持 notify/indicate" />
			</view>
			<button class="full-button" size="mini" @click="applyBlePath">应用手动 UUID</button>
			<view class="uuid-list" v-if="services.length || characteristics.length">
				<text class="hint">服务：{{ services.map(item => item.uuid).join(' / ') || '-' }}</text>
				<text class="hint">特征：{{ characteristics.map(formatCharacteristic).join(' / ') || '-' }}</text>
			</view>
		</view>

		<view class="section">
			<view class="section-title">3. 后续数据调试</view>
			<view class="button-grid">
				<button size="mini" @click="run('Android格式记录列表 0x06', requestRecordListAndroidStyle)">安卓0x06</button>
				<button size="mini" type="primary" @click="run('实时状态 0x13', requestRealtimeState)">实时状态</button>
				<button size="mini" @click="run('睡眠记录列表 0x06', requestRecordList)">记录列表</button>
				<button size="mini" @click="run('清除记录 0x08', clearRecords)">清除记录</button>
			</view>
		</view>

		<view class="section">
			<view class="section-title">4. 睡眠数据分段读取</view>
			<view class="tabs">
				<view class="tab" :class="{ active: sleepReadMode === 'auto' }" @click="sleepReadMode = 'auto'">自动读取</view>
				<view class="tab" :class="{ active: sleepReadMode === 'manual' }" @click="sleepReadMode = 'manual'">手动读取</view>
			</view>
			<view class="hint-box" v-if="recordItems.length">
				<text class="hint-title">可读取记录</text>
				<view class="record-item" v-for="item in recordItems" :key="item.record" @click="fillRecordParams(item)">
					<text>Record {{ item.record }}</text>
					<text>{{ item.sampleCount }} 秒 / timestamp={{ item.timestamp }}</text>
					<text>{{ item.startTimeText }}</text>
					<text>点击填入：Record={{ item.record }} Start=0 Count={{ item.recommendedCount }}</text>
				</view>
			</view>
			<view v-if="sleepReadMode === 'auto'" class="auto-read-panel">
				<view class="button-row">
					<button size="mini" type="primary" :disabled="autoReadingSleep" @click="run('自动读取全部睡眠记录', autoReadAllSleepRecords)">开始自动读取</button>
				</view>
				<text class="param-help" v-if="autoReadingSleep">正在自动读取：Record {{ autoReadProgress.recordIndex }}，Start {{ autoReadProgress.startIndex }}，已完成 {{ autoReadProgress.finishedRecords }}/{{ autoReadProgress.totalRecords }} 条记录。</text>
				<view class="sleep-tree" v-if="sleepDateGroups.length">
					<view class="date-group" v-for="dateGroup in sleepDateGroups" :key="dateGroup.date">
						<text class="date-title">{{ dateGroup.date }}</text>
						<view class="hour-group" v-for="hourGroup in dateGroup.hours" :key="`${dateGroup.date}-${hourGroup.hour}`">
							<text class="hour-title">{{ hourGroup.hour }}:00</text>
							<view class="sample-row head">
								<text>#</text>
								<text>时间</text>
								<text>体动</text>
								<text>血氧</text>
								<text>心率</text>
							</view>
							<view class="sample-row auto-row" :class="{ odd: index % 2 === 1 }" v-for="(sample, index) in hourGroup.samples" :key="sample.key">
								<text>{{ sample.absoluteIndex }}</text>
								<text>{{ sample.timeText }}</text>
								<text>{{ sample.moving }}</text>
								<text>{{ sample.spo2.toFixed(1) }}</text>
								<text>{{ sample.hr.toFixed(1) }}</text>
							</view>
						</view>
					</view>
				</view>
			</view>
			<view v-if="sleepReadMode === 'manual'" class="manual-read-panel">
			<view class="three-fields">
				<view class="field compact">
					<text>Record</text>
					<input v-model.number="recordIndex" type="number" />
				</view>
				<view class="field compact">
					<text>Start</text>
					<input v-model.number="startIndex" type="number" />
				</view>
				<view class="field compact">
					<text>Count</text>
					<input v-model.number="getCount" type="number" />
				</view>
			</view>
			<button class="full-button" size="mini" type="primary" @click="run('读取睡眠数据段 0x17', requestSleepSegment)">读取数据段</button>
			<button class="full-button" size="mini" @click="run('旧版读取睡眠数据段 0x07', requestLegacySleepSegment)">旧版0x07读取</button>
			<view class="button-row segment-actions">
				<button size="mini" @click="prevSegment">上一段</button>
				<button size="mini" @click="nextSegment">下一段</button>
			</view>
			<text class="param-help">Record 是记录编号；Start 是从第几秒样本开始读，第一次填 0；Count 是本次读取多少条样本，建议 32。</text>
			<text class="param-help" v-if="waitingSleepSegment">已发送读取请求，正在等待设备通过 notify 返回数据段。</text>
			<view class="samples" v-if="latestSamples.length">
				<text class="sample-count">本段共展示 {{ latestSamples.length }} 条样本。</text>
				<view class="sample-row head">
					<text>#</text>
					<text>体动</text>
					<text>血氧</text>
					<text>心率</text>
				</view>
				<view class="sample-row" :class="{ odd: index % 2 === 1 }" v-for="(sample, index) in latestSamples" :key="sample.index">
					<text>{{ sample.absoluteIndex ?? sample.index }}</text>
					<text>{{ sample.moving }}</text>
					<text>{{ sample.spo2.toFixed(1) }}</text>
					<text>{{ sample.hr.toFixed(1) }}</text>
				</view>
			</view>
			</view>
		</view>

		<view class="section">
			<view class="section-title">最近解析结果</view>
			<view class="readable" v-if="latestReadable">
				<text class="readable-title">{{ latestReadable.title }}</text>
				<text class="readable-line">命令：{{ latestReadable.command }} / 消息号：{{ latestReadable.messageId }} / 长度字段：{{ latestReadable.lengthField }} / Payload长度：{{ latestReadable.payloadLength }}</text>
				<text class="readable-line" v-if="latestReadable.result">结果：{{ latestReadable.result }}</text>
				<text class="readable-line" v-if="latestReadable.state">状态：{{ latestReadable.state }}</text>
				<text class="readable-line" v-if="latestReadable.values && latestReadable.values.spo2">血氧：{{ latestReadable.values.spo2 }}</text>
				<text class="readable-line" v-if="latestReadable.values && latestReadable.values.hr">心率：{{ latestReadable.values.hr }}</text>
				<text class="readable-line" v-if="latestReadable.payloadText">Payload：{{ latestReadable.payloadText }}</text>
				<text class="readable-line">Raw：{{ latestReadable.rawHex }}</text>
			</view>
			<view class="empty-readable" v-else>
				<text>还没有收到设备反馈。注意：“已写入数据”只是发送给设备，不代表设备已经返回。</text>
			</view>
		</view>

		<view class="section">
			<view class="section-title">日志</view>
			<view class="button-row">
				<button size="mini" @click="logs = []">清空日志</button>
			</view>
			<scroll-view class="log-list" scroll-y :scroll-top="logScrollTop">
				<view v-for="(item, index) in logs" :key="index" class="log-item">
					<text class="log-time">{{ item.time }}</text>
					<text class="log-message">{{ item.message }}</text>
					<text v-if="item.detail" class="log-detail">{{ item.detail }}</text>
				</view>
			</scroll-view>
		</view>
	</view>
</template>

<script setup>
import { computed, onMounted, ref } from 'vue'
import d1Ble from '../../utils/d1Ble'

const devices = ref([])
const services = ref([])
const characteristics = ref([])
const logs = ref([])
const latestSamples = ref([])
const latestReadable = ref(null)
const recordItems = ref([])
const autoConnecting = ref(false)
const autoFlowSteps = ref([
	{ key: 'connect', label: '连接设备', status: 'pending' },
	{ key: 'serial', label: '发现服务并选择串口', status: 'pending' },
	{ key: 'notify', label: '启用 notify', status: 'pending' },
	{ key: 'simple', label: '简单身份验证', status: 'pending' },
	{ key: 'app', label: 'APP 身份验证', status: 'pending' },
	{ key: 'rtc', label: '同步 RTC', status: 'pending' },
	{ key: 'state', label: '获取设备状态', status: 'pending' }
])

const selectedDeviceId = ref('')
const serviceId = ref('')
const writeCharacteristicId = ref('')
const notifyCharacteristicId = ref('')
const deviceName = ref('')
const deviceUid = ref('')
const recordIndex = ref(0)
const startIndex = ref(0)
const getCount = ref(32)
const connected = ref(false)
const waitingSleepSegment = ref(false)
const manualDisconnecting = ref(false)
const sleepReadMode = ref('auto')
const autoReadingSleep = ref(false)
const autoReadProgress = ref({
	recordIndex: '-',
	startIndex: 0,
	finishedRecords: 0,
	totalRecords: 0
})
const sleepSamples = ref([])
const sleepDateGroups = ref([])
const autoReadStartedForList = ref(false)

const logScrollTop = computed(() => logs.value.length * 120)

onMounted(() => {
	d1Ble.on('devices', value => {
		devices.value = value
		if (!selectedDeviceId.value) {
			const preferred = value.find(item => (item.name || item.localName || '').startsWith('TYSM_'))
			selectedDeviceId.value = preferred ? preferred.deviceId : ''
		}
	})
	d1Ble.on('services', value => {
		services.value = value
	})
	d1Ble.on('characteristics', value => {
		characteristics.value = value
		syncPathFromBle()
	})
	d1Ble.on('connection', value => {
		connected.value = Boolean(value.connected)
		if (!value.connected) {
			resetConnectionState(manualDisconnecting.value ? '' : '设备已断开')
			manualDisconnecting.value = false
		}
	})
	d1Ble.on('frame', frame => {
		latestReadable.value = frame.readable
		if (frame.commandCode === 0x06) {
			recordItems.value = frame.records || []
			autoReadStartedForList.value = false
			if (sleepReadMode.value === 'auto' && recordItems.value.length) {
				autoStartSleepRead()
			}
		}
		if (frame.commandCode === 0x17 || frame.commandCode === 0x07) {
			latestSamples.value = normalizeIncomingSleepSamples(frame.samples)
			waitingSleepSegment.value = false
		}
	})
	d1Ble.on('log', item => {
		const tempLog = {
			...item,
			detail: stringifyDetail(item.detail)
		}
		logs.value.push(tempLog)
		if (logs.value.length > 200) {
			logs.value.shift()
		}
	})
})

async function run(label, action) {
	try {
		logs.value.push({ time: new Date().toLocaleTimeString(), message: `开始：${label}` })
		const result = await action()
		if (result) {
			logs.value.push({
				time: new Date().toLocaleTimeString(),
				message: `完成：${label}`,
				detail: stringifyDetail(result)
			})
		}
	} catch (error) {
		logs.value.push({
			time: new Date().toLocaleTimeString(),
			message: `失败：${label}`,
			detail: error.errMsg || error.message || String(error)
		})
	}
}

function stringifyDetail(detail) {
	if (!detail) return ''
	if (typeof detail === 'string') return detail
	try {
		return JSON.stringify(detail, null, 2)
	} catch (error) {
		return String(detail)
	}
}

function syncPathFromBle() {
	serviceId.value = d1Ble.serviceId
	writeCharacteristicId.value = d1Ble.writeCharacteristicId
	notifyCharacteristicId.value = d1Ble.notifyCharacteristicId
	deviceName.value = d1Ble.deviceName
	deviceUid.value = d1Ble.deviceUid
}

function resetConnectionState(reason = '设备连接已重置') {
	connected.value = false
	autoConnecting.value = false
	serviceId.value = ''
	writeCharacteristicId.value = ''
	notifyCharacteristicId.value = ''
	deviceName.value = ''
	deviceUid.value = ''
	services.value = []
	characteristics.value = []
	latestReadable.value = null
	latestSamples.value = []
	recordItems.value = []
	waitingSleepSegment.value = false
	autoReadingSleep.value = false
	autoReadStartedForList.value = false
	sleepSamples.value = []
	sleepDateGroups.value = []
	autoReadProgress.value = {
		recordIndex: '-',
		startIndex: 0,
		finishedRecords: 0,
		totalRecords: 0
	}
	recordIndex.value = 0
	startIndex.value = 0
	getCount.value = 32
	resetFlowStatus()
	if (reason) {
		logs.value.push({
			time: new Date().toLocaleTimeString(),
			message: reason
		})
	}
}

function setFlowStatus(key, status) {
	autoFlowSteps.value = autoFlowSteps.value.map(item => item.key === key ? { ...item, status } : item)
}

function resetFlowStatus() {
	autoFlowSteps.value = autoFlowSteps.value.map(item => ({ ...item, status: 'pending' }))
}

function statusText(status) {
	const map = {
		pending: '待执行',
		running: '进行中',
		done: '完成',
		error: '失败'
	}
	return map[status] || status
}

function applyBlePath() {
	d1Ble.selectPath({
		serviceId: serviceId.value,
		writeCharacteristicId: writeCharacteristicId.value,
		notifyCharacteristicId: notifyCharacteristicId.value
	})
}

function formatCharacteristic(item) {
	const props = item.properties || {}
	const enabled = ['read', 'write', 'writeNoResponse', 'notify', 'indicate']
		.filter(key => props[key])
		.join(',')
	return `${item.uuid}(${enabled || 'unknown'})`
}

function fillRecordParams(item) {
	recordIndex.value = item.record
	startIndex.value = item.recommendedStart
	getCount.value = item.recommendedCount
	latestSamples.value = []
	waitingSleepSegment.value = false
}

function prevSegment() {
	const count = Number(getCount.value) || 32
	startIndex.value = Math.max(0, (Number(startIndex.value) || 0) - count)
	latestSamples.value = []
	waitingSleepSegment.value = false
}

function nextSegment() {
	const count = Number(getCount.value) || 32
	startIndex.value = (Number(startIndex.value) || 0) + count
	latestSamples.value = []
	waitingSleepSegment.value = false
}

function getRecordByIndex(index) {
	const target = Number(index) || 0
	return recordItems.value.find(item => item.record === target)
}

function normalizeRecordSamples(record, start, samples) {
	const sampleCount = Number(record?.sampleCount) || 0
	return (samples || [])
		.map(sample => ({
			...sample,
			absoluteIndex: start + sample.index
		}))
		.filter(sample => sample.absoluteIndex < sampleCount)
}

function normalizeIncomingSleepSamples(samples) {
	const request = d1Ble.lastSleepSegmentRequest || {}
	const record = getRecordByIndex(request.recordIndex ?? recordIndex.value)
	const start = Number(request.startIndex ?? startIndex.value) || 0
	return record
		? normalizeRecordSamples(record, start, samples)
		: (samples || [])
}

function formatDate(date) {
	const year = date.getFullYear()
	const month = String(date.getMonth() + 1).padStart(2, '0')
	const day = String(date.getDate()).padStart(2, '0')
	return `${year}-${month}-${day}`
}

function formatTime(date) {
	return [
		String(date.getHours()).padStart(2, '0'),
		String(date.getMinutes()).padStart(2, '0'),
		String(date.getSeconds()).padStart(2, '0')
	].join(':')
}

function enrichRecordSamples(record, samples) {
	const startTimestamp = Number(record?.timestamp) || 0
	return samples.map(sample => {
		const timestamp = startTimestamp + sample.absoluteIndex
		const date = new Date(timestamp * 1000)
		return {
			...sample,
			key: `${record.record}-${sample.absoluteIndex}`,
			record: record.record,
			timestamp,
			dateText: formatDate(date),
			hourText: String(date.getHours()).padStart(2, '0'),
			timeText: formatTime(date)
		}
	})
}

function rebuildSleepDateGroups() {
	const dateMap = new Map()
	sleepSamples.value.forEach(sample => {
		if (!dateMap.has(sample.dateText)) {
			dateMap.set(sample.dateText, new Map())
		}
		const hourMap = dateMap.get(sample.dateText)
		if (!hourMap.has(sample.hourText)) {
			hourMap.set(sample.hourText, [])
		}
		hourMap.get(sample.hourText).push(sample)
	})
	sleepDateGroups.value = Array.from(dateMap.entries())
		.sort((a, b) => b[0].localeCompare(a[0]))
		.map(([date, hourMap]) => ({
			date,
			hours: Array.from(hourMap.entries())
				.sort((a, b) => Number(b[0]) - Number(a[0]))
				.map(([hour, samples]) => ({
					hour,
					samples: samples.sort((a, b) => a.timestamp - b.timestamp)
				}))
		}))
}

async function autoReadAllSleepRecords() {
	if (!recordItems.value.length) {
		throw new Error('请先获取睡眠记录列表')
	}
	autoReadingSleep.value = true
	sleepSamples.value = []
	sleepDateGroups.value = []
	autoReadProgress.value = {
		recordIndex: '-',
		startIndex: 0,
		finishedRecords: 0,
		totalRecords: recordItems.value.length
	}
	try {
		const records = [...recordItems.value].sort((a, b) => Number(b.timestamp) - Number(a.timestamp))
		for (let recordCursor = 0; recordCursor < records.length; recordCursor += 1) {
			const record = records[recordCursor]
			const sampleCount = Number(record.sampleCount) || 0
			for (let start = 0; start < sampleCount; start += 32) {
				const count = Math.min(32, sampleCount - start)
				autoReadProgress.value = {
					recordIndex: record.record,
					startIndex: start,
					finishedRecords: recordCursor,
					totalRecords: records.length
				}
				const result = await d1Ble.requestSleepSegmentAndWait({
					recordIndex: record.record,
					startIndex: start,
					count
				})
				const validSamples = normalizeRecordSamples(record, start, result.frame.samples)
				sleepSamples.value.push(...enrichRecordSamples(record, validSamples))
				rebuildSleepDateGroups()
			}
			autoReadProgress.value = {
				...autoReadProgress.value,
				finishedRecords: recordCursor + 1
			}
		}
		return {
			records: records.length,
			samples: sleepSamples.value.length,
			groups: sleepDateGroups.value
		}
	} finally {
		autoReadingSleep.value = false
	}
}

async function autoStartSleepRead() {
	if (autoReadingSleep.value || autoReadStartedForList.value) return
	autoReadStartedForList.value = true
	try {
		logs.value.push({ time: new Date().toLocaleTimeString(), message: '开始：自动读取全部睡眠记录' })
		const result = await autoReadAllSleepRecords()
		logs.value.push({
			time: new Date().toLocaleTimeString(),
			message: '完成：自动读取全部睡眠记录',
			detail: stringifyDetail(result)
		})
	} catch (error) {
		logs.value.push({
			time: new Date().toLocaleTimeString(),
			message: '失败：自动读取全部睡眠记录',
			detail: error.errMsg || error.message || String(error)
		})
	}
}

async function closeAdapter() {
	manualDisconnecting.value = true
	try {
		await d1Ble.closeAdapter()
		resetConnectionState('蓝牙适配器关闭，连接状态已清空')
	} finally {
		manualDisconnecting.value = false
	}
}

async function startScan() {
	return d1Ble.startDiscovery()
}

async function stopScan() {
	return d1Ble.stopDiscovery()
}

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
		return {
			deviceName: d1Ble.deviceName,
			deviceUid: d1Ble.deviceUid,
			serviceId: d1Ble.serviceId,
			writeCharacteristicId: d1Ble.writeCharacteristicId,
			notifyCharacteristicId: d1Ble.notifyCharacteristicId,
			state: stateFrame.readable
		}
	} catch (error) {
		const current = autoFlowSteps.value.find(item => item.status === 'running')
		if (current) setFlowStatus(current.key, 'error')
		throw error
	} finally {
		autoConnecting.value = false
		syncPathFromBle()
	}
}

async function disconnect() {
	manualDisconnecting.value = true
	try {
		await d1Ble.disconnect()
		resetConnectionState('已主动断开设备连接')
	} finally {
		manualDisconnecting.value = false
	}
}

async function requestRealtimeState() {
	return d1Ble.requestRealtimeState()
}

async function requestRecordList() {
	return d1Ble.requestRecordList()
}

async function requestRecordListAndroidStyle() {
	return d1Ble.requestRecordListAndroidStyle()
}

async function clearRecords() {
	return d1Ble.clearRecords()
}

async function requestSleepSegment() {
	waitingSleepSegment.value = true
	latestSamples.value = []
	const start = Number(startIndex.value) || 0
	const record = getRecordByIndex(recordIndex.value)
	const result = await d1Ble.requestSleepSegmentAndWait({
		recordIndex: recordIndex.value,
		startIndex: start,
		count: getCount.value
	})
	waitingSleepSegment.value = false
	latestSamples.value = record
		? normalizeRecordSamples(record, start, result.frame.samples)
		: (result.frame.samples || [])
	latestReadable.value = result.frame.readable
	return result.tx
}

async function requestLegacySleepSegment() {
	waitingSleepSegment.value = true
	latestSamples.value = []
	return d1Ble.requestLegacySleepSegment({
		startIndex: startIndex.value,
		count: getCount.value
	})
}
</script>

<style>
page {
	background: #f4f6f8;
	color: #1f2933;
}

.page {
	min-height: 100vh;
	padding: 24rpx;
	box-sizing: border-box;
}

.header {
	display: flex;
	align-items: flex-start;
	justify-content: space-between;
	gap: 24rpx;
	padding: 8rpx 0 20rpx;
}

.title {
	display: block;
	font-size: 42rpx;
	font-weight: 700;
	line-height: 1.25;
}

.subtitle {
	display: block;
	margin-top: 8rpx;
	font-size: 24rpx;
	color: #697586;
}

.status {
	flex-shrink: 0;
	padding: 8rpx 18rpx;
	border-radius: 999rpx;
	background: #e3e8ef;
	color: #4b5565;
	font-size: 24rpx;
}

.status.active {
	background: #d7f5e5;
	color: #126b3a;
}

.section {
	margin-bottom: 20rpx;
	padding: 22rpx;
	background: #ffffff;
	border: 1rpx solid #d8dee8;
	border-radius: 8rpx;
}

.section-title {
	margin-bottom: 18rpx;
	font-size: 30rpx;
	font-weight: 700;
}

.button-row,
.button-grid {
	display: flex;
	flex-wrap: wrap;
	gap: 14rpx;
	margin-bottom: 16rpx;
}

.button-grid button {
	width: calc(50% - 8rpx);
	margin: 0;
}

.tabs {
	display: flex;
	gap: 12rpx;
	margin-bottom: 16rpx;
}

.tab {
	padding: 10rpx 20rpx;
	border: 1rpx solid #d8dee8;
	border-radius: 8rpx;
	background: #f8fafc;
	font-size: 24rpx;
	color: #4b5565;
}

.tab.active {
	border-color: #2277cc;
	background: #eef6ff;
	color: #1f4f82;
	font-weight: 700;
}

.auto-read-panel,
.manual-read-panel {
	margin-top: 8rpx;
}

.sleep-tree {
	margin-top: 16rpx;
}

.date-group {
	margin-top: 16rpx;
	padding: 16rpx;
	border: 1rpx solid #d8dee8;
	border-radius: 8rpx;
	background: #ffffff;
}

.date-title {
	display: block;
	font-size: 28rpx;
	font-weight: 700;
	color: #1f2933;
}

.hour-group {
	margin-top: 14rpx;
}

.hour-title {
	display: block;
	margin-bottom: 8rpx;
	font-size: 24rpx;
	font-weight: 700;
	color: #4b5565;
}

.flow-list {
	display: flex;
	flex-direction: column;
	gap: 10rpx;
	margin-bottom: 18rpx;
}

.flow-item {
	display: flex;
	align-items: center;
	justify-content: space-between;
	gap: 16rpx;
	padding: 14rpx 16rpx;
	border: 1rpx solid #d8dee8;
	border-radius: 8rpx;
	background: #f8fafc;
	font-size: 24rpx;
	color: #4b5565;
}

.flow-item.running {
	border-color: #6aa1da;
	background: #eef6ff;
	color: #1f4f82;
}

.flow-item.done {
	border-color: #a8dec0;
	background: #f0fbf4;
	color: #126b3a;
}

.flow-item.error {
	border-color: #f0aaa6;
	background: #fff3f2;
	color: #a53b35;
}

.full-button {
	width: 100%;
	margin: 12rpx 0 0;
}

.device-list {
	display: flex;
	flex-direction: column;
	gap: 12rpx;
}

.device-item {
	display: flex;
	justify-content: space-between;
	align-items: center;
	gap: 16rpx;
	padding: 18rpx;
	border: 1rpx solid #d8dee8;
	border-radius: 8rpx;
	background: #f8fafc;
}

.device-item.selected {
	border-color: #2277cc;
	background: #eef6ff;
}

.device-name {
	display: block;
	font-size: 28rpx;
	font-weight: 600;
}

.device-id,
.hint {
	display: block;
	margin-top: 6rpx;
	font-size: 22rpx;
	color: #697586;
	word-break: break-all;
}

.hint-box {
	margin-bottom: 18rpx;
	padding: 16rpx;
	border: 1rpx solid #c7d7ea;
	border-radius: 8rpx;
	background: #f2f7fd;
}

.hint-title {
	display: block;
	margin-bottom: 10rpx;
	font-size: 24rpx;
	font-weight: 700;
	color: #1f4f82;
}

.record-item {
	display: flex;
	flex-direction: column;
	gap: 4rpx;
	margin-top: 10rpx;
	padding: 14rpx;
	border: 1rpx solid #d8e5f3;
	border-radius: 8rpx;
	background: #ffffff;
	font-size: 24rpx;
	color: #263442;
}

.rssi {
	flex-shrink: 0;
	font-size: 22rpx;
	color: #4b5565;
}

.field {
	display: flex;
	align-items: center;
	gap: 16rpx;
	margin-bottom: 14rpx;
}

.field text {
	width: 150rpx;
	flex-shrink: 0;
	font-size: 24rpx;
	color: #4b5565;
}

.field input {
	flex: 1;
	height: 72rpx;
	padding: 0 18rpx;
	border: 1rpx solid #d8dee8;
	border-radius: 8rpx;
	background: #f8fafc;
	font-size: 24rpx;
	box-sizing: border-box;
}

.three-fields {
	display: grid;
	grid-template-columns: repeat(3, 1fr);
	gap: 12rpx;
}

.field.compact {
	display: block;
	margin-bottom: 0;
}

.field.compact text {
	display: block;
	width: auto;
	margin-bottom: 8rpx;
}

.samples {
	margin-top: 16rpx;
	border: 1rpx solid #d8dee8;
	border-radius: 8rpx;
	overflow: hidden;
}

.sample-count {
	display: block;
	padding: 12rpx 16rpx;
	background: #f8fafc;
	border-bottom: 1rpx solid #edf1f5;
	font-size: 22rpx;
	color: #4b5565;
}

.param-help {
	display: block;
	margin-top: 12rpx;
	font-size: 22rpx;
	line-height: 1.5;
	color: #697586;
}

.readable {
	padding: 18rpx;
	border: 1rpx solid #d8dee8;
	border-radius: 8rpx;
	background: #f8fafc;
}

.readable-title {
	display: block;
	margin-bottom: 10rpx;
	font-size: 28rpx;
	font-weight: 700;
	color: #1f2933;
}

.readable-line,
.empty-readable text {
	display: block;
	margin-top: 8rpx;
	font-size: 24rpx;
	line-height: 1.45;
	color: #364152;
	word-break: break-all;
}

.empty-readable {
	padding: 18rpx;
	border: 1rpx solid #d8dee8;
	border-radius: 8rpx;
	background: #f8fafc;
}

.sample-row {
	display: grid;
	grid-template-columns: repeat(4, 1fr);
	padding: 12rpx 16rpx;
	border-bottom: 1rpx solid #edf1f5;
	font-size: 24rpx;
}

.sample-row.auto-row,
.hour-group .sample-row.head {
	grid-template-columns: 1fr 1.4fr 1fr 1fr 1fr;
}

.sample-row.odd {
	background: #f7f9fc;
}

.sample-row.head {
	background: #f0f4f8;
	font-weight: 700;
}

.log-list {
	height: 520rpx;
	padding: 14rpx;
	border: 1rpx solid #d8dee8;
	border-radius: 8rpx;
	background: #101828;
	box-sizing: border-box;
}

.log-item {
	margin-bottom: 14rpx;
}

.log-time {
	margin-right: 12rpx;
	color: #8fd3ff;
	font-size: 22rpx;
}

.log-message {
	color: #f8fafc;
	font-size: 24rpx;
}

.log-detail {
	display: block;
	margin-top: 6rpx;
	color: #cdd5df;
	font-size: 22rpx;
	white-space: pre-wrap;
	word-break: break-all;
}
</style>
