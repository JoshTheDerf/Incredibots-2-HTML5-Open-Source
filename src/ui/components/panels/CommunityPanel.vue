<script setup lang="ts">
// Community gallery — robots, replays and challenges other players shared on
// RingStack (rs.shared, see cloudClient.ts). Anyone can browse and load;
// liking, reporting and unsharing need a RingStack sign-in. Loading feeds the
// shared export string into the same import path as the player's own saves,
// so every creation (and its saved part looks) loads exactly as its author saw it.
import { ref, computed, watch, onMounted, onUnmounted } from "vue";
import IbButton from "../IbButton.vue";
import {
	listShared,
	setLiked,
	reportShared,
	unshareEntry,
	type CloudItemType,
	type SharedEntry,
	type SharedSort,
} from "../../cloudClient";
import { rsUser, rsMode, signIn } from "../../ringstack";

const props = withDefaults(defineProps<{ initialKind?: CloudItemType }>(), { initialKind: "robots" });
const emit = defineEmits<{ load: [kind: CloudItemType, id: string]; close: [] }>();

const KINDS: { kind: CloudItemType; label: string }[] = [
	{ kind: "robots", label: "Robots" },
	{ kind: "replays", label: "Replays" },
	{ kind: "challenges", label: "Challenges" },
];
const SORTS: { label: string; value: SharedSort }[] = [
	{ label: "Newest", value: "new" },
	{ label: "Most liked", value: "top" },
	{ label: "Trending", value: "trending" },
];

const kind = ref<CloudItemType>(props.initialKind);
const sort = ref<SharedSort>("new");
const search = ref("");
const entries = ref<SharedEntry[]>([]);
const next = ref<string | null>(null);
const loading = ref(false);
const errorMsg = ref("");
const notice = ref("");
const busyId = ref<string | null>(null);
const reporting = ref<string | null>(null);
const reportReason = ref("");
const confirmUnshare = ref<string | null>(null);

const signedIn = computed(() => !!rsUser.value);
const offline = computed(() => rsMode.value === "offline");
const kindLabel = computed(() => KINDS.find((k) => k.kind === kind.value)?.label.toLowerCase() ?? "creations");

let requestToken = 0;
async function fetchPage(reset: boolean): Promise<void> {
	if (offline.value) return;
	const token = ++requestToken;
	loading.value = true;
	errorMsg.value = "";
	try {
		const res = await listShared({ kind: kind.value, sort: sort.value, q: search.value, cursor: reset ? null : next.value });
		if (token !== requestToken) return;
		entries.value = reset ? res.entries : [...entries.value, ...res.entries];
		next.value = res.next;
	} catch (err) {
		if (token !== requestToken) return;
		errorMsg.value = (err as Error)?.message || "Could not load the gallery.";
		if (reset) entries.value = [];
	} finally {
		if (token === requestToken) loading.value = false;
	}
}

onMounted(() => void fetchPage(true));
// Re-fetch on sign-in so likedByMe / "yours" markers appear.
watch([kind, sort, signedIn, offline], () => void fetchPage(true));
let searchTimer: ReturnType<typeof setTimeout> | undefined;
watch(search, () => {
	clearTimeout(searchTimer);
	searchTimer = setTimeout(() => void fetchPage(true), 350);
});
onUnmounted(() => clearTimeout(searchTimer));

function authorName(e: SharedEntry): string {
	return e.author?.displayName || e.author?.username || "Anonymous builder";
}

function formatDate(ms: number): string {
	try {
		return new Date(ms).toLocaleDateString(undefined, { year: "numeric", month: "short", day: "numeric" });
	} catch {
		return "";
	}
}

async function needSignIn(): Promise<boolean> {
	if (signedIn.value) return true;
	try {
		await signIn();
	} catch (err) {
		errorMsg.value = (err as Error)?.message || "Could not sign in to RingStack.";
	}
	return signedIn.value;
}

async function toggleLike(e: SharedEntry): Promise<void> {
	if (e.mine || busyId.value) return;
	if (!(await needSignIn())) return;
	busyId.value = e.id;
	errorMsg.value = "";
	try {
		const res = await setLiked(e.id, !e.likedByMe);
		e.likes = res.likes;
		e.likedByMe = res.likedByMe;
	} catch (err) {
		errorMsg.value = (err as Error)?.message || "Could not like that.";
	} finally {
		busyId.value = null;
	}
}

function startReport(e: SharedEntry): void {
	reporting.value = reporting.value === e.id ? null : e.id;
	reportReason.value = "";
}

async function sendReport(e: SharedEntry): Promise<void> {
	if (!(await needSignIn())) return;
	busyId.value = e.id;
	errorMsg.value = "";
	try {
		await reportShared(e.id, reportReason.value);
		reporting.value = null;
		notice.value = "Thanks. A moderator will take a look.";
	} catch (err) {
		errorMsg.value = (err as Error)?.message || "Could not send that report.";
	} finally {
		busyId.value = null;
	}
}

async function unshare(e: SharedEntry): Promise<void> {
	if (confirmUnshare.value !== e.id) {
		confirmUnshare.value = e.id;
		return;
	}
	confirmUnshare.value = null;
	busyId.value = e.id;
	try {
		await unshareEntry(e.id);
		entries.value = entries.value.filter((x) => x.id !== e.id);
		notice.value = "Unshared. Your private save is still in My Saves.";
	} catch (err) {
		errorMsg.value = (err as Error)?.message || "Could not unshare that.";
	} finally {
		busyId.value = null;
	}
}
</script>

<template>
	<div class="community-panel ib-panel">
		<p class="title">Community</p>
		<p class="subtitle">Creations shared by Botsmith players on RingStack.</p>

		<div class="kinds" role="tablist">
			<IbButton
				v-for="k in KINDS"
				:key="k.kind"
				family="blue"
				:label="k.label"
				:pressed="kind === k.kind"
				role="tab"
				:aria-selected="kind === k.kind"
				class="kind-btn"
				@click="kind = k.kind"
			/>
		</div>

		<div class="toolbar">
			<UInput v-model="search" size="sm" :placeholder="`Search ${kindLabel}...`" icon="i-lucide-search" class="search" :ui="{ base: 'w-full' }" />
			<USelectMenu v-model="sort" :items="SORTS" value-key="value" :search-input="false" size="sm" class="sort" />
		</div>

		<p v-if="errorMsg" class="error-msg">{{ errorMsg }}</p>
		<p v-else-if="notice" class="ok-msg">{{ notice }}</p>

		<div class="list-area">
			<p v-if="offline" class="empty-msg">RingStack isn't reachable right now, so the gallery can't load.</p>
			<p v-else-if="loading && entries.length === 0" class="empty-msg">Loading...</p>
			<p v-else-if="entries.length === 0" class="empty-msg">
				<template v-if="search">Nothing matches "{{ search }}".</template>
				<template v-else>No shared {{ kindLabel }} yet. Save one with "Share in Community" ticked to be the first!</template>
			</p>
			<div v-else class="cards">
				<article v-for="e in entries" :key="e.id" class="card">
					<div class="card-main">
						<div class="card-head">
							<span class="name">{{ e.title }}</span>
							<span v-if="e.mine" class="yours">Yours</span>
						</div>
						<span class="meta">by {{ authorName(e) }} · {{ formatDate(e.updatedAt) }}</span>
						<p v-if="e.description" class="desc">{{ e.description }}</p>
						<div v-if="e.tags.length" class="tags">
							<span v-for="t in e.tags" :key="t" class="tag">{{ t }}</span>
						</div>
						<div v-if="reporting === e.id" class="report-row">
							<UInput v-model="reportReason" size="xs" placeholder="What's wrong with it?" maxlength="500" class="report-input" :ui="{ base: 'w-full' }" />
							<IbButton family="red" label="Send" class="small-btn" :disabled="reportReason.trim().length < 3 || busyId === e.id" @click="sendReport(e)" />
						</div>
					</div>
					<div class="card-actions">
						<IbButton family="orange" label="Load" class="load-btn" @click="emit('load', kind, e.id)" />
						<button
							type="button"
							class="like-btn"
							:class="{ on: e.likedByMe }"
							:disabled="!!e.mine || busyId === e.id"
							:aria-pressed="!!e.likedByMe"
							:title="e.mine ? 'Likes on your creation' : e.likedByMe ? 'Unlike' : 'Like'"
							@click="toggleLike(e)"
						>
							<span class="heart" aria-hidden="true">{{ e.likedByMe ? "♥" : "♡" }}</span>
							{{ e.likes }}
						</button>
						<button v-if="e.mine" type="button" class="text-btn" @click="unshare(e)">
							{{ confirmUnshare === e.id ? "Sure?" : "Unshare" }}
						</button>
						<button v-else type="button" class="text-btn" @click="startReport(e)">{{ reporting === e.id ? "Cancel" : "Report" }}</button>
					</div>
				</article>
				<IbButton v-if="next" family="blue" :label="loading ? 'Loading...' : 'Load more'" class="more-btn" :disabled="loading" @click="fetchPage(false)" />
			</div>
		</div>

		<div class="bottom-actions">
			<IbButton family="purple" label="Close" class="close-btn" @click="emit('close')" />
		</div>
	</div>
</template>

<style scoped>
.community-panel {
	width: 560px;
	max-width: 100%;
	max-height: min(88dvh, 760px);
	box-sizing: border-box;
	display: flex;
	flex-direction: column;
	gap: 8px;
	padding: 10px 12px 8px;
	color: var(--ib-dark);
}

.title {
	margin: 2px 0 0;
	font-size: 16px;
	font-weight: bold;
	text-align: center;
}

.subtitle {
	margin: 0;
	font-size: 11px;
	text-align: center;
	color: var(--ib-label);
}

.kinds {
	display: flex;
	gap: 6px;
}

.kind-btn {
	flex: 1;
	min-width: 0;
	min-height: 40px;
	font-size: 12px;
}

.toolbar {
	display: flex;
	gap: 6px;
}

.search {
	flex: 1;
	min-width: 0;
}

.sort {
	width: 130px;
	flex-shrink: 0;
}

.error-msg,
.ok-msg {
	margin: 0;
	font-size: 11px;
	text-align: center;
}

.error-msg {
	color: #a11;
}

.ok-msg {
	color: #1a6d2a;
}

.list-area {
	flex: 1;
	min-height: 220px;
	overflow-y: auto;
}

.empty-msg {
	text-align: center;
	font-size: 12px;
	padding: 40px 10px;
	color: var(--ib-label);
}

.cards {
	display: flex;
	flex-direction: column;
	gap: 6px;
}

.card {
	display: flex;
	gap: 10px;
	padding: 8px 10px;
	background: rgba(255, 255, 255, 0.65);
	border: 2px solid rgba(67, 54, 111, 0.15);
	border-radius: 10px;
}

.card-main {
	flex: 1;
	min-width: 0;
	display: flex;
	flex-direction: column;
	gap: 2px;
}

.card-head {
	display: flex;
	align-items: baseline;
	gap: 6px;
}

.name {
	font-size: 13px;
	font-weight: bold;
	overflow-wrap: anywhere;
}

.yours {
	flex-shrink: 0;
	font-size: 9px;
	font-weight: bold;
	text-transform: uppercase;
	padding: 1px 6px;
	border-radius: 999px;
	background: var(--ib-purple-lighter);
	color: var(--ib-purple);
}

.meta {
	font-size: 10.5px;
	color: var(--ib-label);
}

.desc {
	margin: 2px 0 0;
	font-size: 11px;
	line-height: 1.35;
	display: -webkit-box;
	-webkit-line-clamp: 3;
	-webkit-box-orient: vertical;
	overflow: hidden;
	overflow-wrap: anywhere;
}

.tags {
	display: flex;
	flex-wrap: wrap;
	gap: 4px;
	margin-top: 2px;
}

.tag {
	font-size: 9.5px;
	padding: 1px 6px;
	border-radius: 999px;
	background: rgba(67, 54, 111, 0.1);
}

.report-row {
	display: flex;
	gap: 6px;
	align-items: center;
	margin-top: 4px;
}

.report-input {
	flex: 1;
	min-width: 0;
}

.small-btn {
	min-height: 32px;
	min-width: 64px;
	font-size: 11px;
}

.card-actions {
	display: flex;
	flex-direction: column;
	align-items: stretch;
	gap: 4px;
	flex-shrink: 0;
	width: 84px;
}

.load-btn {
	min-height: 38px;
	font-size: 12px;
}

.like-btn {
	display: inline-flex;
	align-items: center;
	justify-content: center;
	gap: 4px;
	min-height: 32px;
	border-radius: 8px;
	border: 2px solid var(--bs-ink);
	background: #fff;
	font-size: 12px;
	font-weight: bold;
	color: var(--ib-dark);
	cursor: pointer;
}

.like-btn.on {
	background: #ffe1ea;
	color: #c2185b;
}

.like-btn:disabled {
	cursor: default;
	opacity: 0.8;
}

.heart {
	font-size: 15px;
	line-height: 1;
	color: #c2185b;
}

.text-btn {
	background: none;
	border: 0;
	padding: 4px 0;
	font-size: 10.5px;
	color: var(--ib-label);
	text-decoration: underline;
	cursor: pointer;
}

.more-btn {
	align-self: center;
	min-width: 140px;
	min-height: 38px;
	font-size: 12px;
	margin: 4px 0;
}

.bottom-actions {
	display: flex;
	justify-content: center;
}

.close-btn {
	min-width: 100px;
	min-height: 40px;
	font-size: 12px;
}

@media (max-width: 480px) {
	.toolbar {
		flex-direction: column;
	}

	.sort {
		width: 100%;
	}
}
</style>
