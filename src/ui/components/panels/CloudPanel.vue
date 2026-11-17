<script setup lang="ts">
// "My saves" window — robots / replays / challenges the signed-in player saved
// to RingStack (private per-player saves, see cloudClient.ts). Load feeds the
// stored export string into the same core import path ImportPanel uses, so the
// serialization codecs are reused unchanged. Signed-out players see a sign-in
// prompt; offline players are told saving needs RingStack (codes and files
// still work).
import { ref, computed, watch, onMounted } from "vue";
import IbButton from "../IbButton.vue";
import { frameTextures } from "../../assets";
import type { CloudItemType, CloudItemSummary } from "../../cloudClient";
import { listItems, deleteItem, mySharedItems, shareItem, unshareItem, type SharedEntry } from "../../cloudClient";
import { rsUser, rsMode, signIn } from "../../ringstack";

const panelStyle = { "--ib-panel-src": `url(${frameTextures.panelFrameCream})` };

const props = withDefaults(defineProps<{ itemType?: CloudItemType }>(), {
	itemType: "robots",
});

const emit = defineEmits<{
	load: [id: string];
	close: [];
	save: [];
}>();

const type = computed(() => props.itemType);

const TYPE_LABELS: Record<CloudItemType, string> = {
	robots: "Robot",
	replays: "Replay",
	challenges: "Challenge",
};

const items = ref<CloudItemSummary[]>([]);
const loading = ref(false);
const errorMsg = ref("");
const search = ref("");
const confirmDelete = ref<string | null>(null);
// Which saves are shared in Community (save id -> entry). Best-effort: if the
// gallery is unavailable the list still works without the badges.
const sharedById = ref(new Map<string, SharedEntry & { status: "live" | "hidden" }>());
const sharingId = ref<string | null>(null);
const okMsg = ref("");

const signedIn = computed(() => !!rsUser.value);
const offline = computed(() => rsMode.value === "offline");

const filtered = computed(() => {
	const q = search.value.trim().toLowerCase();
	if (!q) return items.value;
	return items.value.filter((it) => it.name.toLowerCase().includes(q) || it.description.toLowerCase().includes(q));
});

async function fetchItems(): Promise<void> {
	if (!signedIn.value) {
		items.value = [];
		return;
	}
	loading.value = true;
	errorMsg.value = "";
	try {
		items.value = await listItems(type.value);
		sharedById.value = await mySharedItems(type.value).catch(() => new Map());
	} catch (err) {
		console.warn("[CloudPanel] listItems failed:", err);
		errorMsg.value = (err as Error)?.message || "Could not load your saves.";
		items.value = [];
	} finally {
		loading.value = false;
	}
}

onMounted(fetchItems);
watch([type, signedIn], () => void fetchItems());

async function doSignIn(): Promise<void> {
	errorMsg.value = "";
	try {
		await signIn();
	} catch (err) {
		errorMsg.value = (err as Error)?.message || "Could not sign in to RingStack.";
	}
}

function formatDate(ms: number): string {
	try {
		return new Date(ms).toLocaleDateString(undefined, { year: "numeric", month: "short", day: "numeric" });
	} catch {
		return "";
	}
}

function formatSize(bytes: number): string {
	return bytes < 1024 ? `${bytes} B` : `${(bytes / 1024).toFixed(bytes < 10240 ? 1 : 0)} KB`;
}

function onLoad(item: CloudItemSummary): void {
	emit("load", item.id);
}

async function onDelete(item: CloudItemSummary): Promise<void> {
	if (confirmDelete.value !== item.id) {
		confirmDelete.value = item.id;
		return;
	}
	confirmDelete.value = null;
	loading.value = true;
	try {
		await deleteItem(type.value, item.id);
		await fetchItems();
	} catch (err) {
		console.warn("[CloudPanel] delete failed:", err);
		errorMsg.value = (err as Error)?.message || "Could not delete that save.";
		loading.value = false;
	}
}

async function toggleShare(item: CloudItemSummary): Promise<void> {
	if (sharingId.value) return;
	sharingId.value = item.id;
	errorMsg.value = "";
	okMsg.value = "";
	try {
		if (sharedById.value.has(item.id)) {
			await unshareItem(type.value, item.id);
			okMsg.value = `"${item.name}" is no longer shared.`;
		} else {
			await shareItem(type.value, item.id, { title: item.name, description: item.description });
			okMsg.value = `"${item.name}" is shared in Community.`;
		}
		sharedById.value = await mySharedItems(type.value);
	} catch (err) {
		errorMsg.value = (err as Error)?.message || "Could not change sharing.";
	} finally {
		sharingId.value = null;
	}
}

function save(): void {
	emit("save");
}

function close(): void {
	emit("close");
}
</script>

<template>
	<div class="cloud-panel ib-panel" :style="panelStyle">
		<p class="title">My {{ TYPE_LABELS[type] }}s</p>

		<template v-if="signedIn">
			<div class="toolbar">
				<UInput
					v-model="search"
					size="sm"
					placeholder="Search your saves..."
					icon="i-lucide-search"
					:ui="{ base: 'w-full' }"
					class="search-input"
				/>
			</div>

			<p v-if="errorMsg" class="error-msg">{{ errorMsg }}</p>
			<p v-else-if="okMsg" class="ok-msg">{{ okMsg }}</p>

			<div class="list-area">
				<div v-if="loading && items.length === 0" class="empty-msg">Loading...</div>
				<div v-else-if="filtered.length === 0" class="empty-msg">
					<template v-if="search">No saves match "{{ search }}".</template>
					<template v-else>No saved {{ TYPE_LABELS[type].toLowerCase() }}s yet. Use Save... to keep one here.</template>
				</div>
				<div v-else class="item-list">
					<div v-for="item in filtered" :key="item.id" class="item-row">
						<div class="item-info">
							<span class="item-name">
								{{ item.name }}
								<span v-if="sharedById.get(item.id)?.status === 'hidden'" class="badge hidden" title="Hidden by a moderator">Hidden</span>
								<span v-else-if="sharedById.has(item.id)" class="badge" :title="`${sharedById.get(item.id)?.likes ?? 0} likes`">Shared · {{ sharedById.get(item.id)?.likes ?? 0 }} ♥</span>
							</span>
							<span class="item-meta">{{ formatDate(item.updatedAt) }} · {{ formatSize(item.size) }}</span>
							<span v-if="item.description" class="item-desc">{{ item.description }}</span>
						</div>
						<div class="item-actions">
							<IbButton family="blue" label="Load" class="item-btn" @click="onLoad(item)" />
							<IbButton
								family="orange"
								:label="sharingId === item.id ? '...' : sharedById.has(item.id) ? 'Unshare' : 'Share'"
								class="item-btn"
								:disabled="!!sharingId"
								@click="toggleShare(item)"
							/>
							<IbButton
								family="red"
								:label="confirmDelete === item.id ? 'Sure?' : 'Delete'"
								class="item-btn"
								@click="onDelete(item)"
							/>
						</div>
					</div>
				</div>
			</div>
		</template>

		<div v-else class="signin-area">
			<p v-if="offline" class="empty-msg">
				RingStack isn't reachable right now, so saves can't be loaded. You can still load codes and files from Load Robot...
			</p>
			<template v-else>
				<p class="empty-msg">Sign in with your RingStack account to keep your {{ TYPE_LABELS[type].toLowerCase() }}s and load them on any device.</p>
				<IbButton family="blue" label="Sign in" class="signin-btn" @click="doSignIn" />
			</template>
			<p v-if="errorMsg" class="error-msg">{{ errorMsg }}</p>
		</div>

		<div class="bottom-actions">
			<IbButton family="orange" :label="`Save ${TYPE_LABELS[type]}...`" class="save-btn" @click="save" />
			<IbButton family="purple" label="Close" class="close-btn" @click="close" />
		</div>
	</div>
</template>

<style scoped>
.cloud-panel {
	width: 420px;
	max-width: 100%;
	box-sizing: border-box;
	display: flex;
	flex-direction: column;
	font-family: Arial, Helvetica, sans-serif;
	padding: 10px 12px 8px;
}

.title {
	margin: 2px 0 8px;
	font-size: 16px;
	font-weight: bold;
	text-align: center;
	color: var(--ib-dark);
}

.toolbar {
	display: flex;
	gap: 6px;
	align-items: center;
	margin-bottom: 8px;
}

.search-input {
	flex: 1;
}



.error-msg {
	margin: 0 0 6px;
	font-size: 11px;
	text-align: center;
	color: #a11;
}

.ok-msg {
	margin: 0 0 6px;
	font-size: 11px;
	text-align: center;
	color: #1a6d2a;
}

.badge {
	margin-left: 4px;
	font-size: 9px;
	font-weight: bold;
	text-transform: uppercase;
	padding: 1px 6px;
	border-radius: 999px;
	background: var(--ib-purple-lighter);
	color: var(--ib-purple);
	vertical-align: middle;
}

.badge.hidden {
	background: #f3d0d0;
	color: #8a1c1c;
}

.list-area {
	min-height: 200px;
	max-height: 320px;
	overflow-y: auto;
	margin-bottom: 8px;
}

.empty-msg {
	text-align: center;
	font-size: 12px;
	color: var(--ib-dark);
	padding: 40px 10px;
	opacity: 0.7;
}

.item-list {
	display: flex;
	flex-direction: column;
	gap: 4px;
}

.item-row {
	display: flex;
	align-items: center;
	gap: 8px;
	padding: 6px 8px;
	background: rgba(0, 0, 0, 0.04);
	border-radius: 4px;
}

.item-info {
	flex: 1;
	min-width: 0;
	display: flex;
	flex-direction: column;
	gap: 1px;
}

.item-name {
	font-size: 12px;
	font-weight: bold;
	color: var(--ib-dark);
	overflow: hidden;
	text-overflow: ellipsis;
	white-space: nowrap;
}

.item-meta {
	font-size: 10px;
	color: var(--ib-dark);
	opacity: 0.7;
	overflow: hidden;
	text-overflow: ellipsis;
	white-space: nowrap;
}

.item-desc {
	font-size: 10px;
	color: var(--ib-dark);
	opacity: 0.6;
	overflow: hidden;
	text-overflow: ellipsis;
	white-space: nowrap;
}

.item-actions {
	display: flex;
	flex-direction: column;
	gap: 3px;
	flex-shrink: 0;
}

.item-btn {
	width: 64px;
	height: 26px;
	font-size: 10px;
}




.close-btn {
	width: 80px;
	height: 32px;
	font-size: 12px;
	align-self: center;
}










.bottom-actions {
	display: flex;
	gap: 8px;
	justify-content: center;
	margin-bottom: 4px;
}

.save-btn {
	width: 130px;
	height: 32px;
	font-size: 12px;
}
.signin-area {
	display: flex;
	flex-direction: column;
	align-items: center;
	min-height: 160px;
	justify-content: center;
	margin-bottom: 8px;
}

.signin-area .empty-msg {
	padding: 10px;
}

.signin-btn {
	width: 120px;
	height: 34px;
	font-size: 12px;
}
</style>
