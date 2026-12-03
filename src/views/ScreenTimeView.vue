<script setup lang="ts">
/**
 * El tiempo de pantalla: cuánto se usa cada aplicación, en qué tipo de cosas y a
 * qué hora.
 *
 * Esta pantalla no mide nada. Lo mide `vasak-health-service` —qué ventana estuvo
 * enfocada, descontando la inactividad y el bloqueo— y acá se consulta y se
 * resume. El interruptor prende o apaga ese registro: apagado, lo ya guardado se
 * sigue pudiendo mirar, pero no se cuenta nada nuevo.
 *
 * El interruptor y el borrado viven en `useScreenTimeSettings`, que comparten
 * con «Privacidad y seguridad» (vasak-settings#145). Acá se les enganchan las
 * cargas del informe: se invalidan antes de un cambio y se recargan después.
 */

import { save } from '@tauri-apps/plugin-dialog';
import { readConfig, useConfigStore } from '@vasakgroup/plugin-config-manager';
import { useI18n } from '@vasakgroup/tauri-plugin-i18n';
import {
	ActionButton,
	AlertMessage,
	BarChart,
	type BarChartItem,
	ConfigSection,
	EmptyState,
	PageHeader,
	ProgressBar,
	SegmentedControl,
	type SegmentedOption,
	SelectField,
	StatTile,
	SwitchToggle,
	TextInput,
	ThemeIcon,
} from '@vasakgroup/vue-libvasak';
import { computed, onMounted, ref } from 'vue';
import AppIcon from '@/components/permissions/AppIcon.vue';
import { useGamificationSettings } from '@/composables/useGamificationSettings';
import { useScreenTimeGoals } from '@/composables/useScreenTimeGoals';
import { useScreenTimeSettings } from '@/composables/useScreenTimeSettings';
import {
	exportScreenTime,
	gamification,
	type ScreenTimeReport,
	screenTime,
} from '@/services/health.service';
import { readScreenTimeEnabled } from '@/utils/config-values';
import { achievementIcon, achievementKey, type GamificationProgress } from '@/utils/gamification';
import {
	type Goal,
	type GoalTargetKind,
	type GoalThresholdKind,
	goalKey,
	makeGoal,
} from '@/utils/goals';
import {
	aggregateByApp,
	aggregateByCategory,
	aggregateHourly,
	canAdoptReportedEnabled,
	createRequestGate,
	splitDuration,
	totalMillis,
} from '@/utils/screen-time';

const { t } = useI18n();

/**
 * Las categorías de freedesktop que informa el servicio, con su icono del tema y
 * la clave con que se traducen.
 *
 * El icono sale del tema, como todo acá: son los nombres estándar que el
 * escritorio ya usa para esos grupos. Una categoría que no esté en esta tabla se
 * muestra con su propio nombre crudo y un icono genérico, y la vacía —cuando no
 * se pudo averiguar— cae en «Otras».
 */
const CATEGORIES: Record<string, { icon: string; key: string }> = {
	AudioVideo: { icon: 'applications-multimedia', key: 'audiovideo' },
	Audio: { icon: 'applications-multimedia', key: 'audiovideo' },
	Video: { icon: 'applications-multimedia', key: 'audiovideo' },
	Development: { icon: 'applications-development', key: 'development' },
	Education: { icon: 'applications-science', key: 'education' },
	Game: { icon: 'applications-games', key: 'game' },
	Graphics: { icon: 'applications-graphics', key: 'graphics' },
	Network: { icon: 'applications-internet', key: 'network' },
	Office: { icon: 'applications-office', key: 'office' },
	Science: { icon: 'applications-science', key: 'science' },
	Settings: { icon: 'preferences-system', key: 'settings' },
	System: { icon: 'applications-system', key: 'system' },
	Utility: { icon: 'applications-utilities', key: 'utility' },
};

const achievementName = (id: string) => {
	const key = achievementKey(id);
	return key ? t(`views.screenTime.gamification.achievements.${key}`) : id;
};

const categoryIcon = (category: string) => CATEGORIES[category]?.icon ?? 'application-x-executable';

const categoryName = (category: string) => {
	const known = CATEGORIES[category];
	if (known) return t(`views.screenTime.categories.${known.key}`);
	// Una categoría que la tabla no conoce: su nombre crudo si lo hay, o «Otras».
	return category || t('views.screenTime.categories.other');
};

/** El período que se mira. */
type Period = 'today' | 'week' | 'all';
const period = ref<Period>('week');

const periodOptions = computed<SegmentedOption<Period>[]>(() => [
	{ value: 'today', label: t('views.screenTime.period.today') },
	{ value: 'week', label: t('views.screenTime.period.week') },
	{ value: 'all', label: t('views.screenTime.period.all') },
]);

/** La fecha local `AAAA-MM-DD` de un `Date`: el día que ve quien está sentado. */
const ymd = (date: Date): string => {
	const year = date.getFullYear();
	const month = String(date.getMonth() + 1).padStart(2, '0');
	const day = String(date.getDate()).padStart(2, '0');
	return `${year}-${month}-${day}`;
};

/** El rango `[from, to]` del período elegido. */
const range = (): { from: string; to: string } => {
	const now = new Date();
	const to = ymd(now);
	if (period.value === 'today') return { from: to, to };
	if (period.value === 'week') {
		const start = new Date(now);
		start.setDate(start.getDate() - 6);
		return { from: ymd(start), to };
	}
	// Todo: una fecha bien anterior a cualquier instalación. Los días sin datos no
	// viajan, así que pedir de más no cuesta.
	return { from: '2000-01-01', to };
};

const report = ref<ScreenTimeReport | null>(null);
const loading = ref(true);
/** El error de la carga del informe; los del interruptor y el borrado son de `settings`. */
const loadError = ref('');

const progress = ref<GamificationProgress | null>(null);
const progressLoading = ref(true);
const progressError = ref('');
const progressEmpty = computed(
	() => !!progress.value && progress.value.xp === 0 && progress.value.achievements.length === 0
);

/**
 * El interruptor de la gamificación. Persiste `gamification.enabled` y llama a
 * `SetEnabled` para que el cambio sea inmediato; su `enabled` se siembra del
 * progreso al cargarlo y se recarga tras cada cambio, de donde sale la verdad.
 */
const gamificationSettings = useGamificationSettings((reason) =>
	t('views.screenTime.gamification.errorSaving').replace('{0}', reason)
);
const { enabled: gamificationEnabled, busy: gamificationBusy } = gamificationSettings;
const gamificationError = computed(() => gamificationSettings.error.value || progressError.value);

// El progreso se relee tras cada cambio del interruptor; `enabled` se siembra de
// `progress.enabled`, que es lo que informa el servicio.
const loadProgress = async () => {
	progressError.value = '';
	try {
		progress.value = await gamification();
		gamificationEnabled.value = progress.value.enabled;
	} catch (err) {
		progressError.value = t('views.screenTime.gamification.errorLoading').replace(
			'{0}',
			String(err)
		);
	} finally {
		progressLoading.value = false;
	}
};

/** Prende o apaga la gamificación y recarga el progreso con la verdad del servicio. */
const toggleGamification = async (value: boolean) => {
	await gamificationSettings.toggle(value);
	await loadProgress();
};

const byApp = computed(() => (report.value ? aggregateByApp(report.value) : []));
const byCategory = computed(() => (report.value ? aggregateByCategory(report.value) : []));
const hourly = computed(() => (report.value ? aggregateHourly(report.value) : []));
const total = computed(() => (report.value ? totalMillis(report.value) : 0));

/** El tope para las barras relativas: el uso de la aplicación que más suma. */
const maxApp = computed(() => byApp.value[0]?.millis ?? 0);
const maxCategory = computed(() => byCategory.value[0]?.millis ?? 0);

const hasData = computed(() => total.value > 0);

/** Las 24 barras del desglose por hora, con su duración escrita. */
const hourlyBars = computed<BarChartItem[]>(() =>
	hourly.value.map((millis, hour) => ({
		key: String(hour),
		label: String(hour).padStart(2, '0'),
		shortLabel: String(hour),
		value: millis,
		valueLabel: formatDuration(millis),
	}))
);

/** Una duración como «2 h 15 min», sin segundos: en hábitos de uso no dicen nada. */
function formatDuration(millis: number): string {
	const { hours, minutes } = splitDuration(millis);
	if (hours > 0 && minutes > 0) {
		return t('views.screenTime.duration.hm')
			.replace('{0}', String(hours))
			.replace('{1}', String(minutes));
	}
	if (hours > 0) {
		return t('views.screenTime.duration.hoursOnly').replace('{0}', String(hours));
	}
	return t('views.screenTime.duration.minutesOnly').replace('{0}', String(minutes));
}

/** El porcentaje de una barra relativa, acotado por si el tope fuera cero. */
const relative = (millis: number, max: number) => (max > 0 ? (millis / max) * 100 : 0);

/**
 * El secuenciador de pedidos.
 *
 * `screenTime()` tarda, y entre que se pide y que contesta puede haberse cambiado
 * de período, tocado el interruptor o borrado el historial. Sin esto, una
 * respuesta vieja pisa el estado nuevo: los totales del período anterior bajo el
 * rótulo nuevo, o el `enabled` de antes encima del que se acaba de elegir. La
 * lógica, y sus pruebas, viven en `utils/screen-time`.
 */
const gate = createRequestGate();

/**
 * El interruptor y el borrado. Mientras un cambio está en curso
 * (`togglePending`), el interruptor lo gobierna quien lo tocó: una carga que
 * resuelva en ese rato no adopta el `enabled` que trae el servicio, que todavía
 * puede ser el de antes del `SetEnabled`.
 */
const settings = useScreenTimeSettings(
	{
		saved: () => t('views.screenTime.saved'),
		errorSaving: (reason) => t('views.screenTime.errorSaving').replace('{0}', reason),
		errorClearing: (reason) => t('views.screenTime.clear.errorClearing').replace('{0}', reason),
	},
	{
		// Una carga en vuelo es de antes del cambio y no debe pisarlo.
		onBeforeChange: () => gate.invalidate(),
		// Ya resuelto, reconciliar con el servicio. Sólo tras un cambio aceptado:
		// si falló, quedan el error y el estado revertido.
		onAfterChange: async (succeeded) => {
			if (succeeded) await load();
		},
		// Una carga que resuelva después del borrado traería de vuelta lo borrado.
		onBeforeClear: () => gate.invalidate(),
		onAfterClear: () => load(),
	}
);
const { enabled, busy, confirmingClear, successMessage } = settings;
const exporting = ref(false);
const exportError = ref('');

/**
 * Las metas de tiempo de pantalla: un tope o un objetivo de minutos por día, por
 * aplicación o por categoría. No hay método de D-Bus: esto escribe la sección
 * `goals` de `vasak.conf` y el servicio la relee por tick. La lógica pura
 * —parsear, validar, formatear— vive en `utils/goals`.
 */
const goals = useScreenTimeGoals({
	saving: (reason) => t('views.screenTime.goals.errorSaving').replace('{0}', reason),
	loading: (reason) => t('views.screenTime.goals.errorLoading').replace('{0}', reason),
});

const error = computed(
	() => settings.error.value || loadError.value || exportError.value || goals.error.value
);

/**
 * El formulario de metas no acepta nada mientras hay un guardado en curso ni si
 * la carga inicial falló: sin una lectura buena del archivo, agregar pisaría las
 * metas que tenga. El error ya se ve arriba.
 */
const goalFormDisabled = computed(() => goals.busy.value || !goals.ready.value);

// Lo que la persona está armando o editando.
const goalTargetKind = ref<GoalTargetKind>('app');
const goalTargetValue = ref('');
const goalThresholdKind = ref<GoalThresholdKind>('limit');
/** Los minutos como texto: `TextInput` modela cadenas; se parsean al validar. */
const goalMinutes = ref('');
/** La clave de la meta que se está editando, o `null` si se está agregando. */
const editingKey = ref<string | null>(null);

const goalTargetKindOptions = computed<SegmentedOption<GoalTargetKind>[]>(() => [
	{ value: 'app', label: t('views.screenTime.goals.target.app') },
	{ value: 'category', label: t('views.screenTime.goals.target.category') },
]);
const goalThresholdKindOptions = computed<SegmentedOption<GoalThresholdKind>[]>(() => [
	{ value: 'limit', label: t('views.screenTime.goals.threshold.limit') },
	{ value: 'target', label: t('views.screenTime.goals.threshold.target') },
]);

/**
 * Qué destinos se ofrecen, con un marcador de posición primero.
 *
 * Son los que el informe cargado ya vio —el servicio compara la meta contra la
 * categoría exacta que informa cada aplicación, así que ofrecer sólo lo visto
 * evita metas que nunca van a coincidir (shortcut: no se puede fijar meta a algo
 * sin uso todavía; se amplía si alguien lo pide)—. Al editar se suma el destino
 * de la meta por si ya no aparece en el informe actual, para que siga elegible.
 */
const goalTargetOptions = computed(() => {
	const placeholder = { value: '', label: t('views.screenTime.goals.chooseTarget') };
	const seen =
		goalTargetKind.value === 'app'
			? byApp.value.map((a) => ({ value: a.app_id, label: a.name }))
			: byCategory.value
					.filter((c) => c.category)
					.map((c) => ({ value: c.category, label: categoryName(c.category) }));
	const current = goalTargetValue.value;
	if (current && !seen.some((o) => o.value === current)) {
		seen.unshift({ value: current, label: goalTargetLabel(goalTargetKind.value, current) });
	}
	return [placeholder, ...seen];
});

/**
 * La meta que se arma con lo elegido, o `null` si todavía no es válida.
 *
 * Los minutos se convierten entero con `Number` —no `parseInt`, que se traga
 * `1.5` como 1 y `1e2` como 1—: `makeGoal` exige entero positivo, así que `1.5`
 * cae inválido y `1e2` vale 100. La cadena vacía da `NaN`, que también es inválida.
 */
const draftGoal = computed(() =>
	makeGoal(
		goalTargetKind.value,
		goalTargetValue.value,
		goalThresholdKind.value,
		Number(goalMinutes.value)
	)
);

/**
 * Cambia entre aplicación y categoría y borra el destino: las opciones son otras.
 *
 * Va en el manejador del control y no en un `watch` sobre `goalTargetKind`: el
 * `watch` también se dispararía al poblar el formulario para editar —que fija el
 * tipo y después el destino—, y lo borraría dejando «Guardar» deshabilitado.
 */
function changeGoalTargetKind(kind: GoalTargetKind) {
	goalTargetKind.value = kind;
	goalTargetValue.value = '';
}

/** El nombre visible de un destino: el de la aplicación vista, o el de la categoría. */
function goalTargetLabel(kind: GoalTargetKind, value: string): string {
	if (kind === 'category') return categoryName(value);
	return byApp.value.find((a) => a.app_id === value)?.name ?? value;
}

/** El icono de un destino, del tema: el de la aplicación o el de la categoría. */
function goalTargetIcon(goal: Goal): string {
	if (goal.target.kind === 'category') return categoryIcon(goal.target.value);
	return (
		byApp.value.find((a) => a.app_id === goal.target.value)?.icon ?? 'application-x-executable'
	);
}

/** Una meta escrita como la lee quien la puso: «≤ 30 min/día en Firefox». */
function goalDescription(goal: Goal): string {
	const key =
		goal.threshold.kind === 'limit'
			? 'views.screenTime.goals.item.limit'
			: 'views.screenTime.goals.item.target';
	return t(key)
		.replace('{0}', formatDuration(goal.threshold.minutes * 60000))
		.replace('{1}', goalTargetLabel(goal.target.kind, goal.target.value));
}

/** Deja el formulario como para agregar una meta nueva. */
function resetGoalForm() {
	editingKey.value = null;
	goalTargetKind.value = 'app';
	goalTargetValue.value = '';
	goalThresholdKind.value = 'limit';
	goalMinutes.value = '';
}

/** Carga una meta en el formulario para editarla. */
function editGoal(goal: Goal) {
	editingKey.value = goalKey(goal);
	goalTargetKind.value = goal.target.kind;
	goalTargetValue.value = goal.target.value;
	goalThresholdKind.value = goal.threshold.kind;
	goalMinutes.value = String(goal.threshold.minutes);
}

/**
 * Guarda la meta que se está armando o editando y limpia el formulario.
 *
 * Al editar se pasa la clave original: si se le cambió el destino, hay que sacar
 * la meta vieja además de la del destino nuevo, o quedaría duplicada la original.
 */
async function saveGoal() {
	const goal = draftGoal.value;
	if (!goal) return;
	await goals.upsert(goal, editingKey.value ?? undefined);
	if (!goals.error.value) resetGoalForm();
}

/** El rango con el que se cargó el informe que está en pantalla, para exportar
 * eso y no un rango recalculado (que a la medianoche podría dar otro día). */
const loadedRange = ref<{ from: string; to: string } | null>(null);

/** Exporta el período que se mira: elige dónde guardar y le pide el archivo al backend. */
const exportAs = async (format: 'csv' | 'json') => {
	// Sin informe en pantalla no hay rango que exportar; el botón ya está
	// deshabilitado, esto es la red por las dudas.
	if (!loadedRange.value) return;
	const { from, to } = loadedRange.value;
	exporting.value = true;
	exportError.value = '';
	successMessage.value = '';
	try {
		const path = await save({
			defaultPath: `${t('views.screenTime.export.fileName')}-${from}_${to}.${format}`,
			filters: [{ name: format.toUpperCase(), extensions: [format] }],
		});
		// Cancelado: no se hace nada.
		if (!path) return;
		await exportScreenTime(from, to, format, path);
		successMessage.value = t('views.screenTime.export.done');
	} catch (err) {
		exportError.value = t('views.screenTime.export.error').replace('{0}', String(err));
	} finally {
		exporting.value = false;
	}
};

const load = async () => {
	const ticket = gate.begin();
	loading.value = true;
	loadError.value = '';
	try {
		const { from, to } = range();
		const result = await screenTime(from, to);
		if (!ticket.isCurrent()) return;
		report.value = result;
		loadedRange.value = { from, to };
		// El interruptor no se toca si hay un toggle en curso: su estado optimista
		// manda hasta que el toggle se resuelva.
		if (canAdoptReportedEnabled(ticket.isCurrent(), settings.togglePending.value)) {
			enabled.value = result.enabled;
		}
	} catch (err) {
		if (ticket.isCurrent()) {
			// Soltar lo que hubiera: una carga que falló no deja datos viejos en
			// pantalla rotulados con el período que se acaba de elegir.
			report.value = null;
			loadedRange.value = null;
			loadError.value = t('views.screenTime.errorLoading').replace('{0}', String(err));
		}
	} finally {
		if (ticket.done()) loading.value = false;
	}
};

const changePeriod = async (value: Period) => {
	period.value = value;
	// Soltar los datos del período anterior: si la carga nueva falla, no quedan los
	// totales viejos rotulados con el período nuevo. El rango se suelta con ellos,
	// así no se exporta el del informe que ya no está en pantalla.
	report.value = null;
	loadedRange.value = null;
	await load();
};

onMounted(async () => {
	try {
		// Dejar la configuración cargada en el store, como el resto de las pantallas.
		const store = useConfigStore();
		await store.loadConfig();
		const config = await readConfig();
		enabled.value = readScreenTimeEnabled(config);
	} catch {
		// Si la configuración no se pudo leer, el estado real llega igual con el
		// informe de abajo.
	}
	await Promise.all([load(), loadProgress(), goals.load()]);
});
</script>

<template>
	<div ref="root" class="@container flex min-h-full flex-col gap-4">
		<PageHeader
			size="lg"
			:eyebrow="t('sidebar.system')"
			:title="t('views.screenTime.title')"
			:description="t('views.screenTime.description')"
		>
			<template #actions>
				<SegmentedControl
					:model-value="period"
					:options="periodOptions"
					:label="t('views.screenTime.periodLabel')"
					@update:model-value="(value: Period | null) => { if (value) changePeriod(value); }"
				/>
			</template>
		</PageHeader>

		<AlertMessage v-if="error" tone="error">{{ error }}</AlertMessage>
		<AlertMessage v-if="successMessage" tone="success">{{ successMessage }}</AlertMessage>

		<!-- El interruptor. Va arriba de todo porque es lo que gobierna a lo demás:
		     apagado, lo guardado se sigue viendo pero no se suma nada nuevo. -->
		<ConfigSection :title="t('views.screenTime.record')">
			<div class="flex flex-wrap items-start justify-between gap-4">
				<p class="min-w-0 flex-1 text-sm text-tx-muted">
					{{ t('views.screenTime.recordHint') }}
				</p>
				<SwitchToggle
					:label="t('views.screenTime.record')"
					:model-value="enabled"
					:disabled="busy"
					@update:model-value="(value) => settings.toggle(value)"
				/>
			</div>
		</ConfigSection>

		<!-- Las metas: un tope o un objetivo de minutos por día, por aplicación o
		     por categoría. Se escriben en `vasak.conf`; el servicio las relee y
		     avisa al cruzar el umbral del día. -->
		<ConfigSection
			:title="t('views.screenTime.goals.title')"
			:description="t('views.screenTime.goals.description')"
		>
			<form class="flex flex-wrap items-end gap-2" @submit.prevent="saveGoal">
				<SegmentedControl
					:model-value="goalTargetKind"
					:options="goalTargetKindOptions"
					:label="t('views.screenTime.goals.target.label')"
					variant="chips"
					:disabled="goalFormDisabled"
					@update:model-value="(value: GoalTargetKind | null) => { if (value) changeGoalTargetKind(value); }"
				/>
				<SelectField
					v-model="goalTargetValue"
					class="min-w-40 flex-1"
					:label="t('views.screenTime.goals.targetField')"
					:options="goalTargetOptions"
					:disabled="goalFormDisabled"
				/>
				<SegmentedControl
					:model-value="goalThresholdKind"
					:options="goalThresholdKindOptions"
					:label="t('views.screenTime.goals.threshold.label')"
					variant="chips"
					:disabled="goalFormDisabled"
					@update:model-value="(value: GoalThresholdKind | null) => { if (value) goalThresholdKind = value; }"
				/>
				<TextInput
					v-model="goalMinutes"
					type="number"
					class="w-28"
					:placeholder="t('views.screenTime.goals.minutesPlaceholder')"
					:ariaLabel="t('views.screenTime.goals.minutes')"
					:invalid="goalMinutes.trim() !== '' && !draftGoal"
					:disabled="goalFormDisabled"
				/>
				<ActionButton
					variant="primary"
					icon="list-add"
					:label="editingKey ? t('views.screenTime.goals.save') : t('views.screenTime.goals.add')"
					:disabled="goalFormDisabled || !draftGoal"
					@click="saveGoal"
				/>
				<ActionButton
					v-if="editingKey"
					variant="secondary"
					icon="edit-undo"
					:label="t('common.cancel')"
					:disabled="goals.busy.value"
					@click="resetGoalForm"
				/>
			</form>

			<p v-if="goals.goals.value.length === 0" class="text-sm text-tx-muted">
				{{ t('views.screenTime.goals.empty') }}
			</p>
			<ul v-else class="flex flex-col gap-2">
				<li
					v-for="goal in goals.goals.value"
					:key="goalKey(goal)"
					class="flex items-center gap-3 rounded-corner-m border border-ui-border bg-ui-surface/70 p-3"
				>
					<AppIcon v-if="goal.target.kind === 'app'" :name="goalTargetIcon(goal)" />
					<span
						v-else
						class="flex size-9 shrink-0 items-center justify-center overflow-hidden rounded-corner-xs border border-ui-border bg-ui-bg/60"
					>
						<ThemeIcon :name="goalTargetIcon(goal)" :size="24" type="symbol" />
					</span>
					<p class="min-w-0 flex-1 truncate text-sm text-tx-main">{{ goalDescription(goal) }}</p>
					<div class="flex shrink-0 gap-2">
						<ActionButton
							variant="secondary"
							size="sm"
							icon="document-edit"
							:label="t('views.screenTime.goals.edit')"
							:disabled="goals.busy.value"
							@click="editGoal(goal)"
						/>
						<ActionButton
							variant="secondary"
							size="sm"
							icon="list-remove"
							:label="t('views.screenTime.goals.remove')"
							:disabled="goals.busy.value"
							@click="goals.remove(goal)"
						/>
					</div>
				</li>
			</ul>
		</ConfigSection>

		<EmptyState
			v-if="loading"
			:title="t('views.screenTime.loading')"
			icon="preferences-system-time"
			bordered
		/>

		<template v-else>
			<EmptyState
				v-if="!hasData"
				:title="t('views.screenTime.noData.title')"
				:note="enabled ? t('views.screenTime.noData.note') : t('views.screenTime.noData.disabled')"
				icon="preferences-system-time"
				bordered
			/>

			<template v-else>
				<!-- El resumen: el total y el alcance de lo que se está mirando. -->
				<div class="grid grid-cols-1 gap-3 @sm:grid-cols-2">
					<StatTile
						:label="t('views.screenTime.summary.total')"
						:value="formatDuration(total)"
						icon="preferences-system-time"
					/>
					<StatTile
						:label="t('views.screenTime.summary.apps')"
						:value="String(byApp.length)"
						icon="applications-other"
					/>
				</div>

				<!-- Por aplicación: la pregunta de «¿en qué se me va el tiempo?». -->
				<ConfigSection :title="t('views.screenTime.byApp.title')">
					<ul class="flex flex-col gap-3">
						<li v-for="app in byApp" :key="app.app_id" class="flex items-center gap-3">
							<AppIcon :name="app.icon" />
							<div class="flex min-w-0 flex-1 flex-col gap-1">
								<div class="flex items-baseline justify-between gap-2">
									<span class="min-w-0 truncate font-medium text-tx-main">{{ app.name }}</span>
									<span class="shrink-0 text-sm text-tx-muted">{{ formatDuration(app.millis) }}</span>
								</div>
								<ProgressBar :value="relative(app.millis, maxApp)" :label="app.name" size="xs" />
							</div>
						</li>
					</ul>
				</ConfigSection>

				<!-- Por categoría: en qué tipo de cosas, sumando el `category` de cada
				     aplicación. -->
				<ConfigSection :title="t('views.screenTime.byCategory.title')">
					<ul class="flex flex-col gap-3">
						<li v-for="cat in byCategory" :key="cat.category" class="flex items-center gap-3">
							<span
								class="flex size-9 shrink-0 items-center justify-center overflow-hidden rounded-corner-xs border border-ui-border bg-ui-bg/60"
							>
								<ThemeIcon :name="categoryIcon(cat.category)" :size="24" type="symbol" />
							</span>
							<div class="flex min-w-0 flex-1 flex-col gap-1">
								<div class="flex items-baseline justify-between gap-2">
									<span class="min-w-0 truncate font-medium text-tx-main">{{ categoryName(cat.category) }}</span>
									<span class="shrink-0 text-sm text-tx-muted">{{ formatDuration(cat.millis) }}</span>
								</div>
								<ProgressBar :value="relative(cat.millis, maxCategory)" :label="categoryName(cat.category)" size="xs" />
							</div>
						</li>
					</ul>
				</ConfigSection>

				<!-- Por horario: a qué hora del día, con las 24 cubetas de todos los
				     días sumadas. -->
				<ConfigSection
					:title="t('views.screenTime.byHour.title')"
					:description="t('views.screenTime.byHour.description')"
				>
					<BarChart :bars="hourlyBars" :label="t('views.screenTime.byHour.title')" />
				</ConfigSection>
			</template>
		</template>

		<!-- El progreso de gamificación. El interruptor prende o apaga la capa en el
		     acto; apagada, lo ganado se sigue viendo pero no se suma nada nuevo. -->
		<ConfigSection
			:title="t('views.screenTime.gamification.title')"
			:description="t('views.screenTime.gamification.description')"
		>
			<div class="flex flex-wrap items-start justify-between gap-4">
				<p class="min-w-0 flex-1 text-sm text-tx-muted">
					{{ t('views.screenTime.gamification.toggleHint') }}
				</p>
				<SwitchToggle
					:label="t('views.screenTime.gamification.toggle')"
					:model-value="gamificationEnabled"
					:disabled="gamificationBusy || progressLoading"
					@update:model-value="(value) => toggleGamification(value)"
				/>
			</div>

			<AlertMessage v-if="gamificationError" tone="error">{{ gamificationError }}</AlertMessage>

			<EmptyState
				v-if="progressLoading"
				:title="t('views.screenTime.gamification.loading')"
				icon="starred"
				bordered
			/>
			<EmptyState
				v-else-if="progress && !progress.enabled"
				:title="t('views.screenTime.gamification.off.title')"
				:note="t('views.screenTime.gamification.off.note')"
				icon="starred"
				bordered
			/>
			<EmptyState
				v-else-if="progressEmpty"
				:title="t('views.screenTime.gamification.empty.title')"
				:note="t('views.screenTime.gamification.empty.note')"
				icon="starred"
				bordered
			/>
			<div v-else-if="progress" class="flex flex-col gap-3">
				<div class="grid grid-cols-1 gap-3 @sm:grid-cols-2">
					<StatTile
						:label="t('views.screenTime.gamification.xp')"
						:value="String(progress.xp)"
						icon="starred"
					/>
					<StatTile
						:label="t('views.screenTime.gamification.streak')"
						:value="String(progress.streak_days)"
						icon="view-calendar"
					/>
				</div>
				<template v-if="progress.achievements.length > 0">
					<h3 class="text-sm font-medium text-tx-muted">
						{{ t('views.screenTime.gamification.achievementsTitle') }}
					</h3>
					<ul class="flex flex-wrap gap-2">
						<li
							v-for="id in progress.achievements"
							:key="id"
							class="flex min-h-8 min-w-0 items-center gap-2 rounded-corner-m border border-ui-border bg-ui-surface/70 px-3 py-1"
						>
							<ThemeIcon :name="achievementIcon(id)" :size="20" type="symbol" />
							<span class="min-w-0 truncate text-sm text-tx-main">{{ achievementName(id) }}</span>
						</li>
					</ul>
				</template>
			</div>
		</ConfigSection>

		<!-- Exportar el período que se mira a un archivo CSV o JSON. -->
		<ConfigSection
			:title="t('views.screenTime.export.title')"
			:description="t('views.screenTime.export.description')"
		>
			<div class="flex flex-wrap gap-2">
				<ActionButton
					icon="document-save"
					:label="t('views.screenTime.export.csv')"
					:disabled="exporting || !loadedRange"
					@click="exportAs('csv')"
				/>
				<ActionButton
					icon="document-save"
					:label="t('views.screenTime.export.json')"
					:disabled="exporting || !loadedRange"
					@click="exportAs('json')"
				/>
			</div>
		</ConfigSection>

		<!-- Borrar el historial. Destructivo y no se deshace, así que pide una
		     confirmación en el lugar antes de llamar a `ClearScreenTime`. -->
		<ConfigSection
			:title="t('views.screenTime.clear.title')"
			:description="t('views.screenTime.clear.description')"
		>
			<div v-if="!confirmingClear">
				<button
					type="button"
					:disabled="busy"
					class="w-fit rounded-corner-m border border-ui-border px-4 py-2 text-sm font-medium text-status-error hover:bg-ui-surface disabled:opacity-50"
					@click="confirmingClear = true"
				>
					{{ t('views.screenTime.clear.button') }}
				</button>
			</div>
			<div v-else class="flex flex-wrap items-center gap-3">
				<p class="min-w-0 flex-1 text-sm text-tx-main">{{ t('views.screenTime.clear.confirm') }}</p>
				<div class="flex shrink-0 gap-2">
					<button
						type="button"
						:disabled="busy"
						class="rounded-corner-m bg-status-error px-4 py-2 text-sm font-medium text-tx-on-error disabled:opacity-50"
						@click="settings.clear()"
					>
						{{ t('views.screenTime.clear.confirmButton') }}
					</button>
					<button
						type="button"
						:disabled="busy"
						class="rounded-corner-m border border-ui-border px-4 py-2 text-sm text-tx-muted hover:bg-ui-surface disabled:opacity-50"
						@click="confirmingClear = false"
					>
						{{ t('common.cancel') }}
					</button>
				</div>
			</div>
		</ConfigSection>
	</div>
</template>
