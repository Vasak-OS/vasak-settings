<script setup lang="ts">
/**
 * «Asistente»: el servicio de Lince, su nombre, el modelo, el consentimiento por
 * dominio y la memoria. Sólo maqueta; la lógica está en `useAssistantSettings`
 * y en `utils/assistant-*`.
 */
import { useI18n } from '@vasakgroup/tauri-plugin-i18n';
import {
	ActionButton,
	AlertMessage,
	Badge,
	ConfigSection,
	Dialog,
	DialogContent,
	DialogDescription,
	DialogHeader,
	DialogTitle,
	FormGroup,
	PageHeader,
	PasswordField,
	SearchSelect,
	SegmentedControl,
	SettingRow,
	SwitchRow,
	TextInput,
	ThemeIcon,
} from '@vasakgroup/vue-libvasak';
import { computed, onMounted, ref } from 'vue';
import { useAssistantSettings } from '@/composables/useAssistantSettings';
import {
	ASSISTANT_PROVIDERS,
	canSaveKey,
	DEFAULT_URLS,
	isLoopbackHost,
} from '@/utils/assistant-config';
import {
	ASSISTANT_PRESETS,
	type AssistantPreset,
	GENERIC_PRESET_ICON,
	presetForUrl,
} from '@/utils/assistant-presets';
import {
	type ConsentRow,
	canClearMemory,
	canToggleMemory,
	consentRows,
	formatBytes,
	memoryRow,
	remoteNotice,
	serviceView,
} from '@/utils/assistant-state';

const { t } = useI18n();

/** Los siete datos que se pueden compartir con un proveedor remoto, en el orden del contrato D-Bus. */
const SHARING_KEYS = [
	'shareMemory',
	'shareMail',
	'shareCalendar',
	'shareContacts',
	'shareFiles',
	'shareLogs',
	'shareStatus',
] as const;

const settings = useAssistantSettings({
	saved: () => t('views.assistant.saved'),
	errorSaving: (reason) => t('views.assistant.errorSaving').replace('{0}', () => reason),
	errorService: (reason) => t('views.assistant.errorService').replace('{0}', () => reason),
	invalidName: () => t('views.assistant.name.invalid'),
	emptyKey: () => t('views.assistant.key.empty'),
	errorScopeUnsupported: () => t('views.assistant.sharing.unsupported'),
	errorMemory: (reason) => t('views.assistant.memory.error').replace('{0}', () => reason),
	errorConsent: (reason) => t('views.assistant.consent.error').replace('{0}', () => reason),
	errorConsentRead: (reason) => t('views.assistant.consent.readError').replace('{0}', () => reason),
	keyKept: () => t('views.assistant.provider.keyKept'),
	errorLogin: (reason) => t('views.assistant.session.error').replace('{0}', () => reason),
});
const { unit, status, capabilities, models, hasKey, config, draft, busy } = settings;

const view = computed(() => serviceView(unit.value, status.value));
// Carpetas y sitios se guardan por D-Bus (o en `vasak.conf` con un demonio viejo, `null`):
// sin el servicio encendido (`undefined`) no hay dónde guardarlos. Lo que se comparte con
// el proveedor remoto sólo existe en el demonio nuevo.
const scopeEditable = computed(() => settings.scope.value !== undefined);
const sharingEditable = computed(() => !!settings.scope.value);
const installed = computed(() => !!unit.value?.installed);
const notice = computed(() => remoteNotice(status.value?.model ?? null));
const rows = computed(() => consentRows(capabilities.value, settings.consent.value));

/** El texto bajo cada interruptor de consentimiento, según su estado. */
const consentHint = (row: ConsentRow): string => {
	// Sin una lectura buena el estado es desconocido, no «apagado».
	if (!settings.consentLoaded.value) return t('views.assistant.consent.unknown');
	if (row.granted && !row.available)
		return row.reason || t('views.assistant.consent.grantedUnavailable');
	return '';
};
const memory = computed(() =>
	memoryRow(unit.value, settings.memoryStatus.value, settings.memoryError.value)
);
const memoryHint = computed(() => {
	if (memory.value.state === 'error')
		return t('views.assistant.memory.readError').replace('{0}', () => memory.value.reason);
	if (memory.value.state === 'unsupported') return t('views.assistant.memory.unsupported');
	if (memory.value.state !== 'ready') return t('views.assistant.memory.needsService');
	return (!memory.value.available && memory.value.reason) || t('views.assistant.memory.hint');
});

const modeOptions = computed(() => [
	{ value: 'local', label: t('views.assistant.model.local') },
	{ value: 'remote', label: t('views.assistant.model.remote') },
]);
// Anthropic espera el inicio de sesión (vasak-assistant#76): el demonio lo rechaza hoy.
const backendOptions = ASSISTANT_PROVIDERS.filter((value) => value !== 'anthropic').map(
	(value) => ({
		value,
		label: value === 'ollama' ? 'Ollama' : value === 'openai' ? 'OpenAI' : 'Anthropic',
	})
);

/** Los modelos del proveedor, más el elegido si todavía no figura en la lista. */
const modelOptions = computed(() => {
	const names = [...(models.value ?? [])];
	if (draft.value.model && !names.includes(draft.value.model)) names.unshift(draft.value.model);
	return names.map((name) => ({ valor: name, etiqueta: name }));
});

const changeBackend = (backend: string | null) => {
	if (!backend) return;
	const previous = draft.value.backend as keyof typeof DEFAULT_URLS;
	// Si la dirección era la de fábrica del proveedor anterior, acompaña al cambio.
	if (draft.value.url === DEFAULT_URLS[previous]) {
		draft.value.url = DEFAULT_URLS[backend as keyof typeof DEFAULT_URLS];
	}
	draft.value.backend = backend;
};

const keyAllowed = computed(() => canSaveKey(unit.value, config.value, draft.value));
const keyState = computed(() => {
	const state =
		hasKey.value === null
			? t('views.assistant.key.unavailable')
			: hasKey.value === undefined
				? ''
				: hasKey.value
					? t('views.assistant.key.stored')
					: t('views.assistant.key.missing');
	const why = !unit.value?.active
		? t('views.assistant.key.needsService')
		: !keyAllowed.value
			? t('views.assistant.key.needsSaveModel')
			: '';
	const bound = t('views.assistant.key.boundTo').replace('{0}', () => config.value.url);
	return [state, why, bound].filter(Boolean).join(' · ');
});

// Sesión del login web (Claude): «no disponible» si el demonio es viejo o no hay `ant`.
const sessionState = computed(() => {
	const has = settings.hasSession.value;
	if (settings.loggingIn.value) return t('views.assistant.session.loggingIn');
	if (has === undefined) return '';
	if (has === null) return t('views.assistant.session.unavailable');
	return has ? t('views.assistant.session.active') : t('views.assistant.session.missing');
});
// El preset abierto (con su clave a medias) y el que está en uso.
const selected = ref<AssistantPreset | null>(null);
const storedPreset = computed(() =>
	settings.provider.value ? presetForUrl(settings.provider.value.url) : undefined
);
// Con un cambio guardado y sin reiniciar el servicio sigue con el anterior: no está «en uso».
const activePreset = computed(() =>
	settings.restartPending.value ? undefined : storedPreset.value
);
const savedPreset = computed(() =>
	settings.restartPending.value ? storedPreset.value : undefined
);
const outdatedDaemon = computed(() => settings.provider.value === null);

const canLogin = computed(
	() =>
		!!unit.value?.active &&
		!outdatedDaemon.value &&
		settings.hasSession.value !== null &&
		!busy.value &&
		!settings.loggingIn.value
);
const presetBusy = computed(() => busy.value || !unit.value?.active || outdatedDaemon.value);
const cloudHost = (preset: AssistantPreset): string => {
	try {
		return new URL(preset.url).host;
	} catch {
		return preset.url;
	}
};
const needsCloudNotice = (preset: AssistantPreset): boolean =>
	preset.allowRemote && !isLoopbackHost(preset.url);
const pickPreset = (preset: AssistantPreset) => {
	if (!preset.enabled) return;
	settings.keyDraft.value = '';
	selected.value = selected.value?.id === preset.id ? null : preset;
};
const applyPreset = async () => {
	if (!selected.value) return;
	await settings.selectPreset(selected.value, settings.keyDraft.value);
	if (!settings.error.value) selected.value = null;
};
const pendingModelOptions = computed(() =>
	(models.value ?? []).map((name) => ({ valor: name, etiqueta: name }))
);

onMounted(settings.refresh);
</script>

<template>
	<div class="@container flex min-h-full flex-col gap-4">
		<PageHeader
			size="lg"
			:eyebrow="t('sidebar.system')"
			:title="t('views.assistant.title')"
			:description="t('views.assistant.description')"
			icon="internet-chat"
		/>

		<AlertMessage v-if="settings.error.value" tone="error">{{ settings.error.value }}</AlertMessage>
		<AlertMessage v-if="settings.successMessage.value" tone="success">
			{{ settings.successMessage.value }}
		</AlertMessage>
		<AlertMessage v-if="notice" tone="warning">
			{{ t('views.assistant.remoteNotice').replace('{0}', () => notice?.host ?? '') }}
		</AlertMessage>

		<div class="grid grid-cols-1 items-start gap-4 @lg:grid-cols-2">
			<ConfigSection :title="t('views.assistant.service.title')">
				<SwitchRow
					:label="t('views.assistant.service.label')"
					:description="installed ? t('views.assistant.service.hint') : t('views.assistant.service.notInstalledHint')"
					:model-value="!!unit?.enabled"
					:disabled="busy || !installed"
					@update:model-value="(value) => settings.toggleService(value)"
				/>
				<div class="mt-3 flex min-w-0 flex-wrap items-center gap-2">
					<Badge
						dot
						:tone="view === 'ready' ? 'success' : view === 'unavailable' ? 'error' : 'neutral'"
						:label="t(`views.assistant.service.state.${view}`)"
					/>
					<span v-if="view === 'unavailable' && status?.reason" class="min-w-0 text-sm text-tx-muted">
						{{ status.reason }}
					</span>
				</div>
			</ConfigSection>

			<ConfigSection :title="t('views.assistant.name.title')">
				<FormGroup
					:label="t('views.assistant.name.label')"
					:help="t('views.assistant.name.hint')"
					v-slot="{ id, describedBy }"
				>
					<TextInput
						:id="id"
						v-model="settings.nameDraft.value"
						:described-by="describedBy"
						:disabled="busy"
					/>
				</FormGroup>
				<div class="mt-3">
					<ActionButton :label="t('views.assistant.name.save')" :disabled="busy" @click="settings.saveName()" />
				</div>
			</ConfigSection>

			<ConfigSection
				:title="t('views.assistant.provider.title')"
				:description="t('views.assistant.provider.description')"
				class="@lg:col-span-2"
			>
				<div class="flex flex-col gap-4">
					<AlertMessage v-if="settings.provider.value === null" tone="warning">
						{{ t('views.assistant.provider.outdated') }}
					</AlertMessage>
					<AlertMessage v-else-if="!unit?.active" tone="info">
						{{ t('views.assistant.provider.needsService') }}
					</AlertMessage>
					<AlertMessage v-if="settings.providerErrors.value.length" tone="error">
						{{ t('views.assistant.provider.rejected') }}
						<span v-for="key in settings.providerErrors.value" :key="key" class="block">{{ t(key) }}</span>
					</AlertMessage>
					<AlertMessage v-if="settings.restartPending.value" tone="info">
						<span class="flex min-w-0 flex-wrap items-center gap-2">
							<span class="min-w-0">{{ t('views.assistant.provider.restart.pending') }}</span>
							<ActionButton
								:label="t('views.assistant.provider.restart.now')"
								variant="secondary"
								:disabled="busy"
								@click="settings.askRestart()"
							/>
						</span>
					</AlertMessage>

					<ul class="m-0 grid list-none grid-cols-1 gap-2 p-0 @md:grid-cols-2 @2xl:grid-cols-3">
						<li v-for="preset in ASSISTANT_PRESETS" :key="preset.id" class="min-w-0">
							<button
								type="button"
								class="flex min-h-12 w-full min-w-0 items-center gap-3 rounded-corner-m border border-ui-border bg-ui-surface/70 px-3 py-2 text-left shadow-surface-xs transition-colors hover:bg-ui-hover focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ui-focus disabled:cursor-not-allowed disabled:opacity-60 disabled:hover:bg-ui-surface/70"
								:class="selected?.id === preset.id || activePreset?.id === preset.id ? 'border-primary bg-primary/10' : ''"
								:aria-pressed="selected?.id === preset.id"
								:disabled="!preset.enabled || presetBusy"
								@click="pickPreset(preset)"
							>
								<ThemeIcon
									:name="preset.icon"
									:fallbacks="[GENERIC_PRESET_ICON]"
									:type="preset.iconType"
									:size="20"
								/>
								<span class="min-w-0 flex-1 truncate text-sm font-medium">{{ preset.label }}</span>
								<Badge
									v-if="!preset.enabled"
									tone="neutral"
									:label="t('views.assistant.provider.comingSoon')"
								/>
								<Badge
									v-else-if="savedPreset?.id === preset.id"
									tone="warning"
									:label="t('views.assistant.provider.savedPending')"
								/>
								<Badge
									v-else-if="activePreset?.id === preset.id"
									tone="success"
									:label="t('views.assistant.provider.current')"
								/>
							</button>
						</li>
					</ul>

					<div v-if="selected" class="flex flex-col gap-3 rounded-corner-m border border-ui-border bg-ui-surface/70 p-3">
						<AlertMessage v-if="needsCloudNotice(selected)" tone="warning">
							{{ t('views.assistant.provider.cloudNotice').replace('{0}', () => cloudHost(selected as AssistantPreset)) }}
						</AlertMessage>
						<FormGroup
							v-if="selected.auth === 'key'"
							:label="t('views.assistant.key.label')"
							:help="t('views.assistant.provider.keyKeep')"
							v-slot="{ id, describedBy }"
						>
							<PasswordField
								:id="id"
								v-model="settings.keyDraft.value"
								:described-by="describedBy"
								:placeholder="t('views.assistant.key.placeholder')"
								autocomplete="new-password"
								:disabled="presetBusy"
							/>
						</FormGroup>
						<p v-if="selected.auth === 'oauth'" class="m-0 text-sm text-tx-muted">
							{{ t('views.assistant.session.hint') }}
						</p>
						<div>
							<ActionButton
								:label="t('views.assistant.provider.apply')"
								:disabled="presetBusy"
								@click="applyPreset()"
							/>
						</div>
					</div>

					<div
						v-if="storedPreset?.auth === 'oauth'"
						class="flex flex-col gap-3 rounded-corner-m border border-ui-border bg-ui-surface/70 p-3"
					>
						<SettingRow :label="t('views.assistant.session.label')">
							<span class="text-sm text-tx-muted">{{ sessionState }}</span>
						</SettingRow>
						<p v-if="settings.hasSession.value === null" class="m-0 text-sm text-tx-muted">
							{{ t('views.assistant.session.unavailableHint') }}
						</p>
						<div>
							<ActionButton
								:label="settings.loggingIn.value ? t('views.assistant.session.loggingIn') : t('views.assistant.session.login')"
								:disabled="!canLogin"
								@click="settings.loginProvider()"
							/>
						</div>
					</div>

					<div
						v-if="settings.modelPending.value && !settings.restartPending.value"
						class="flex flex-col gap-3 rounded-corner-m border border-primary/40 bg-primary/5 p-3"
					>
						<p class="m-0 text-sm font-medium">{{ t('views.assistant.provider.pickModel.title') }}</p>
						<p class="m-0 text-sm text-tx-muted">{{ t('views.assistant.provider.pickModel.hint') }}</p>
						<FormGroup :label="t('views.assistant.model.name')" v-slot="{ id, describedBy }">
							<SearchSelect
								v-if="models"
								v-model="settings.modelChoice.value"
								:options="pendingModelOptions"
								:label="t('views.assistant.model.name')"
								:button-id="id"
								:disabled="presetBusy"
							/>
							<template v-else>
								<TextInput
									:id="id"
									v-model="settings.modelChoice.value"
									:described-by="describedBy"
									:disabled="presetBusy"
								/>
								<p class="mt-1 text-sm text-tx-muted">{{ t('views.assistant.provider.pickModel.noList') }}</p>
							</template>
						</FormGroup>
						<div>
							<ActionButton
								:label="t('views.assistant.provider.pickModel.use')"
								:disabled="presetBusy || !settings.modelChoice.value.trim()"
								@click="settings.selectModel()"
							/>
						</div>
					</div>
				</div>
			</ConfigSection>

			<ConfigSection :title="t('views.assistant.provider.advanced')" class="@lg:col-span-2">
				<div class="flex flex-col gap-4">
					<SettingRow :label="t('views.assistant.model.mode')">
						<SegmentedControl
							:model-value="draft.remote ? 'remote' : 'local'"
							:options="modeOptions"
							:label="t('views.assistant.model.mode')"
							:disabled="busy"
							@update:model-value="(value: string | null) => { if (value) draft.remote = value === 'remote'; }"
						/>
					</SettingRow>
					<SettingRow :label="t('views.assistant.model.backend')">
						<SegmentedControl
							:model-value="draft.backend"
							:options="backendOptions"
							:label="t('views.assistant.model.backend')"
							:disabled="busy"
							@update:model-value="changeBackend"
						/>
					</SettingRow>
					<FormGroup :label="t('views.assistant.model.url')" v-slot="{ id, describedBy }">
						<TextInput :id="id" v-model="draft.url" type="url" :described-by="describedBy" :disabled="busy" />
					</FormGroup>
					<FormGroup :label="t('views.assistant.model.name')" v-slot="{ id, describedBy }">
						<SearchSelect
							v-if="models"
							v-model="draft.model"
							:options="modelOptions"
							:label="t('views.assistant.model.name')"
							:button-id="id"
							:disabled="busy"
						/>
						<template v-else>
							<TextInput :id="id" v-model="draft.model" :described-by="describedBy" :disabled="busy" />
							<p v-if="unit?.active" class="mt-1 text-sm text-tx-muted">
								{{ t('views.assistant.model.noModelList') }}
							</p>
						</template>
					</FormGroup>

					<FormGroup
						v-if="draft.backend === 'openai'"
						:label="t('views.assistant.key.label')"
						:help="keyState"
						v-slot="{ id, describedBy }"
					>
						<PasswordField
							:id="id"
							v-model="settings.keyDraft.value"
							:described-by="describedBy"
							:placeholder="t('views.assistant.key.placeholder')"
							autocomplete="new-password"
							:disabled="busy || hasKey === null || !keyAllowed"
						/>
						<div class="mt-2">
							<ActionButton
								:label="t('views.assistant.key.save')"
								variant="secondary"
								:disabled="busy || hasKey === null || !keyAllowed"
								@click="settings.saveKey()"
							/>
						</div>
					</FormGroup>

					<AlertMessage v-for="key in settings.modelErrors.value" :key="key" tone="error">
						{{ t(key) }}
					</AlertMessage>
					<AlertMessage tone="info">{{ t('views.assistant.model.restartNotice') }}</AlertMessage>
					<div>
						<ActionButton :label="t('views.assistant.model.save')" :disabled="busy" @click="settings.saveModel()" />
					</div>
				</div>
			</ConfigSection>

			<ConfigSection
				:title="t('views.assistant.consent.title')"
				:description="t('views.assistant.consent.description')"
			>
				<div class="flex flex-col gap-2">
					<AlertMessage v-if="settings.consentError.value" tone="error">
						{{ settings.consentError.value }}
					</AlertMessage>
					<SwitchRow
						v-for="row in rows"
						:key="row.domain"
						:label="t(`views.assistant.consent.domains.${row.domain}`)"
						:description="consentHint(row)"
						:model-value="row.granted"
						:disabled="busy || !row.resource || !settings.consentLoaded.value"
						@update:model-value="(value) => settings.toggleConsent(row.domain, value)"
					/>
				</div>
			</ConfigSection>

			<ConfigSection
				:title="t('views.assistant.sharing.title')"
				:description="t('views.assistant.sharing.description')"
			>
				<div class="flex flex-col gap-2">
					<AlertMessage v-if="settings.scope.value === null" tone="info">
						{{ t('views.assistant.sharing.unsupported') }}
					</AlertMessage>
					<AlertMessage v-else-if="settings.scope.value === undefined" tone="info">
						{{ t('views.assistant.sharing.needsService') }}
					</AlertMessage>
					<SwitchRow
						v-for="key in SHARING_KEYS"
						:key="key"
						:label="t(`views.assistant.sharing.items.${key}.label`)"
						:description="t(`views.assistant.sharing.items.${key}.hint`)"
						:model-value="settings.sharing.value[key]"
						:disabled="busy || !sharingEditable"
						@update:model-value="(value) => settings.saveSharing(key, value)"
					/>
				</div>
			</ConfigSection>

			<ConfigSection
				:title="t('views.assistant.files.title')"
				:description="t('views.assistant.files.description')"
			>
				<div class="flex flex-col gap-2">
					<AlertMessage v-if="settings.scope.value === undefined" tone="info">
						{{ t('views.assistant.sharing.needsService') }}
					</AlertMessage>
					<p v-if="!config.filesRoots.length" class="text-sm text-tx-muted">
						{{ t('views.assistant.files.empty') }}
					</p>
					<div
						v-for="root in config.filesRoots"
						:key="root"
						class="flex items-center justify-between gap-3 rounded-corner-m bg-ui-surface/70 px-3 py-2"
					>
						<span class="min-w-0 truncate text-sm" :title="root">{{ root }}</span>
						<ActionButton
							:label="t('views.assistant.files.remove')"
							variant="secondary"
							:disabled="busy || !scopeEditable"
							@click="settings.removeFilesRoot(root)"
						/>
					</div>
					<div>
						<ActionButton
							:label="t('views.assistant.files.add')"
							:disabled="busy || !scopeEditable"
							@click="settings.addFilesRoot()"
						/>
					</div>
				</div>
			</ConfigSection>

			<ConfigSection
				:title="t('views.assistant.web.title')"
				:description="t('views.assistant.web.description')"
			>
				<div class="flex flex-col gap-2">
					<AlertMessage v-if="settings.scope.value === undefined" tone="info">
						{{ t('views.assistant.sharing.needsService') }}
					</AlertMessage>
					<p v-if="!config.webAllowedHosts.length" class="text-sm text-tx-muted">
						{{ t('views.assistant.web.empty') }}
					</p>
					<div
						v-for="host in config.webAllowedHosts"
						:key="host"
						class="flex items-center justify-between gap-3 rounded-corner-m bg-ui-surface/70 px-3 py-2"
					>
						<span class="min-w-0 truncate text-sm" :title="host">{{ host }}</span>
						<ActionButton
							:label="t('views.assistant.web.remove')"
							variant="secondary"
							:disabled="busy || !scopeEditable"
							@click="settings.removeWebHost(host)"
						/>
					</div>
					<form
						class="flex flex-wrap items-end gap-2"
						@submit.prevent="settings.addWebHost()"
					>
						<FormGroup
							class="min-w-0 flex-1"
							:label="t('views.assistant.web.label')"
							v-slot="{ id, describedBy }"
						>
							<TextInput
								:id="id"
								v-model="settings.webHostDraft.value"
								:described-by="describedBy"
								:placeholder="t('views.assistant.web.placeholder')"
								:disabled="busy || !scopeEditable"
							/>
						</FormGroup>
						<ActionButton
							:label="t('views.assistant.web.add')"
							:disabled="busy || !scopeEditable || !settings.webHostDraft.value.trim()"
							@click="settings.addWebHost()"
						/>
					</form>
				</div>
			</ConfigSection>

			<ConfigSection
				:title="t('views.assistant.logs.title')"
				:description="t('views.assistant.logs.description')"
			>
				<div class="flex flex-col gap-2">
					<AlertMessage v-if="settings.scope.value === null" tone="info">
						{{ t('views.assistant.sharing.unsupported') }}
					</AlertMessage>
					<AlertMessage v-else-if="settings.scope.value === undefined" tone="info">
						{{ t('views.assistant.sharing.needsService') }}
					</AlertMessage>
					<SwitchRow
						:label="t('views.assistant.logs.system.label')"
						:description="t('views.assistant.logs.system.hint')"
						:model-value="settings.logsAllowSystem.value"
						:disabled="busy || !sharingEditable"
						@update:model-value="(value) => settings.saveLogsAllowSystem(value)"
					/>
					<p class="mt-1 text-sm font-medium">{{ t('views.assistant.logs.units.title') }}</p>
					<p class="text-sm text-tx-muted">
						{{ t('views.assistant.logs.units.description') }}
					</p>
					<p v-if="!settings.logsAllowedUnits.value.length" class="text-sm text-tx-muted">
						{{ t('views.assistant.logs.units.empty') }}
					</p>
					<div
						v-for="unit in settings.logsAllowedUnits.value"
						:key="unit"
						class="flex items-center justify-between gap-3 rounded-corner-m bg-ui-surface/70 px-3 py-2"
					>
						<span class="min-w-0 truncate text-sm" :title="unit">{{ unit }}</span>
						<ActionButton
							:label="t('views.assistant.logs.units.remove')"
							variant="secondary"
							:disabled="busy || !sharingEditable"
							@click="settings.removeLogUnit(unit)"
						/>
					</div>
					<form
						class="flex flex-wrap items-end gap-2"
						@submit.prevent="settings.addLogUnit()"
					>
						<FormGroup
							class="min-w-0 flex-1"
							:label="t('views.assistant.logs.units.label')"
							v-slot="{ id, describedBy }"
						>
							<TextInput
								:id="id"
								v-model="settings.logUnitDraft.value"
								:described-by="describedBy"
								:placeholder="t('views.assistant.logs.units.placeholder')"
								:disabled="busy || !sharingEditable"
							/>
						</FormGroup>
						<ActionButton
							:label="t('views.assistant.logs.units.add')"
							:disabled="busy || !sharingEditable || !settings.logUnitDraft.value.trim()"
							@click="settings.addLogUnit()"
						/>
					</form>
				</div>
			</ConfigSection>

			<ConfigSection :title="t('views.assistant.memory.title')">
				<SwitchRow
					:label="t('views.assistant.memory.label')"
					:description="memoryHint"
					:model-value="memory.enabled"
					:disabled="busy || !canToggleMemory(memory)"
					@update:model-value="(value) => settings.toggleMemory(value)"
				/>
				<p v-if="memory.state === 'ready'" class="mt-3 min-w-0 text-sm text-tx-muted">
					{{ t('views.assistant.memory.size').replace('{0}', () => formatBytes(memory.bytes)) }}
				</p>
				<div class="mt-3">
					<ActionButton
						:label="t('views.assistant.memory.clear')"
						variant="danger"
						:disabled="busy || !canClearMemory(memory)"
						@click="settings.clearMemory()"
					/>
				</div>
			</ConfigSection>

			<Dialog :open="settings.confirmingRestart.value" @update:open="(open: boolean) => { if (!open) settings.cancelRestart(); }">
				<DialogContent size="md">
					<DialogHeader close-style="label" :close-label="t('common.close')">
						<DialogTitle>{{ t('views.assistant.provider.restart.title') }}</DialogTitle>
						<DialogDescription>{{ t('views.assistant.provider.restart.body') }}</DialogDescription>
					</DialogHeader>
					<div class="mt-4 flex flex-wrap justify-end gap-2">
						<ActionButton :label="t('common.cancel')" variant="secondary" @click="settings.cancelRestart()" />
						<ActionButton
							:label="t('views.assistant.provider.restart.confirm')"
							:disabled="busy"
							@click="settings.confirmRestart()"
						/>
					</div>
				</DialogContent>
			</Dialog>

			<Dialog :open="settings.confirmingClear.value" @update:open="(open: boolean) => { if (!open) settings.cancelClear(); }">
				<DialogContent size="md">
					<DialogHeader close-style="label" :close-label="t('common.close')">
						<DialogTitle>{{ t('views.assistant.memory.confirmTitle') }}</DialogTitle>
						<DialogDescription>{{ t('views.assistant.memory.confirmBody') }}</DialogDescription>
					</DialogHeader>
					<div class="mt-4 flex flex-wrap justify-end gap-2">
						<ActionButton :label="t('common.cancel')" variant="secondary" @click="settings.cancelClear()" />
						<ActionButton
							:label="t('views.assistant.memory.clear')"
							variant="danger"
							:disabled="busy"
							@click="settings.confirmClear()"
						/>
					</div>
				</DialogContent>
			</Dialog>
		</div>
	</div>
</template>
