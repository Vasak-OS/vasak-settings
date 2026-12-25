<script lang="ts" setup>
/**
 * Los buscadores web del lanzador (`vasak-prism`), para editarlos.
 *
 * Edita la sección `launcher.web` de `vasak.conf`: cada buscador con su bang
 * —el disparador que se escribe tras `!`—, su nombre y su URL con el marcador
 * `%s` donde va la consulta, más el buscador por defecto (el que atiende lo
 * escrito sin bang). El lanzador los lee de las mismas claves; esta pantalla
 * sólo los escribe.
 *
 * Es presentacional, como el resto de los controles: recibe la configuración y
 * avisa cuando cambia. Quien lo usa (`LauncherView`) la lee y la guarda.
 *
 * Los buscadores se editan como una **lista** y no como el objeto que son en el
 * archivo: así se puede agregar, quitar y renombrar el bang sin pelear con las
 * claves de un objeto. La conversión a objeto la hace `writeLauncherWeb` al
 * guardar. La validación de acá es un aviso temprano; la regla final la impone
 * el lanzador, que saltea lo que no cierra.
 */
import { useI18n } from '@vasakgroup/tauri-plugin-i18n';
import { ActionButton, ConfigSection, SelectField, TextInput } from '@vasakgroup/vue-libvasak';
import { computed, ref, watch } from 'vue';
import {
	type LauncherSearcher,
	type LauncherWeb,
	resolveSearchTemplate,
	type SearcherFieldIssue,
	validateLauncherSearchers,
} from '@/utils/config-values';

const props = defineProps<{ modelValue: LauncherWeb }>();
const emit = defineEmits<{ 'update:modelValue': [LauncherWeb] }>();

/**
 * La identidad del buscador por defecto es su **fila**, no el texto de su bang.
 * Se guarda la posición de esa fila; el bang persistido se deriva de ella al
 * emitir. Así, con dos filas que comparten el bang (un choque a medio resolver),
 * renombrar la fila del default lo mantiene en ella sea cual sea el orden de las
 * filas, y renombrar otra fila no se lo lleva. Rastrear por el texto del bang no
 * puede distinguir esos casos cuando el bang está duplicado.
 *
 * El índice es -1 cuando no hay default (bang vacío o que no coincide con
 * ninguna fila). Se re-sincroniza desde el modelo sólo ante un cambio externo
 * (la carga): nuestros propios emits no lo disparan, porque ahí el bang del
 * modelo ya es el de la fila que tenemos marcada.
 */
const defaultIndex = ref(-1);

watch(
	() => props.modelValue,
	(web) => {
		const marked = web.searchers[defaultIndex.value]?.bang;
		if (marked !== undefined && marked.toLowerCase() === web.default.toLowerCase()) return;
		defaultIndex.value =
			web.default === ''
				? -1
				: web.searchers.findIndex(
						(searcher) => searcher.bang.toLowerCase() === web.default.toLowerCase()
					);
	},
	{ immediate: true }
);

/** El bang de la fila marcada como default, o '' si no hay fila marcada. */
function defaultBang(searchers: LauncherSearcher[], index: number): string {
	return searchers[index]?.bang ?? '';
}

/** El índice del primer buscador entero (bang y URL sin problema), o 0, o -1. */
function firstEnteroIndex(searchers: LauncherSearcher[]): number {
	if (searchers.length === 0) return -1;
	const problems = validateLauncherSearchers(searchers);
	const entero = searchers.findIndex(
		(_searcher, i) => problems[i]?.bang === undefined && problems[i]?.url === undefined
	);
	return Math.max(entero, 0);
}

const { t } = useI18n();

/** La consulta de muestra de la vista previa: lo que vería el usuario al buscar. */
const SAMPLE_QUERY = 'vasak os';

const issues = computed(() => validateLauncherSearchers(props.modelValue.searchers));

/** El texto de un problema, o cadena vacía si no hay. */
function issueText(issue: SearcherFieldIssue | undefined): string {
	return issue ? t(`views.launcher.searchers.errors.${issue}`) : '';
}

/**
 * Las opciones del buscador por defecto: sólo los buscadores **enteros** —bang y
 * URL sin problema—, porque elegir como defecto uno con el bang bueno pero la URL
 * rota no tendría sentido. El valor es el bang; la etiqueta, el nombre con el bang.
 */
const defaultOptions = computed(() =>
	props.modelValue.searchers
		.filter(
			(_searcher, index) =>
				issues.value[index]?.bang === undefined && issues.value[index]?.url === undefined
		)
		.map((searcher) => ({
			value: searcher.bang,
			label: `${searcher.name.trim() || searcher.bang} (!${searcher.bang})`,
		}))
);

function emitWeb(web: LauncherWeb) {
	emit('update:modelValue', web);
}

/** Emite el modelo con el bang del default derivado de su fila marcada. */
function emitWithDefault(searchers: LauncherSearcher[]) {
	emitWeb({ default: defaultBang(searchers, defaultIndex.value), searchers });
}

function setField(index: number, field: 'bang' | 'name' | 'url', value: string) {
	const searchers = props.modelValue.searchers.map((searcher, i) =>
		i === index ? { ...searcher, [field]: value } : searcher
	);
	// El default se deriva de su fila: si se renombró esa fila, su bang nuevo pasa
	// a ser el default automáticamente; renombrar otra fila no lo toca.
	emitWithDefault(searchers);
}

function setDefault(value: string) {
	// El valor es el bang de un buscador entero (único entre los enteros), así que
	// basta con ubicar su fila para marcarla como default.
	defaultIndex.value = props.modelValue.searchers.findIndex((searcher) => searcher.bang === value);
	emitWithDefault(props.modelValue.searchers);
}

function add() {
	emitWithDefault([...props.modelValue.searchers, { bang: '', name: '', url: '' }]);
}

function remove(index: number) {
	const searchers = props.modelValue.searchers.filter((_, i) => i !== index);
	// Al quitar la fila del default, se elige otra entera de las que quedan (o
	// ninguna si no queda); al quitar una fila anterior, el default se corre una
	// posición para seguir apuntando a la misma fila.
	if (index === defaultIndex.value) defaultIndex.value = firstEnteroIndex(searchers);
	else if (index < defaultIndex.value) defaultIndex.value -= 1;
	emitWithDefault(searchers);
}

/** La vista previa de una entrada, con una consulta de muestra codificada. */
function preview(url: string): string {
	return resolveSearchTemplate(url, SAMPLE_QUERY);
}
</script>

<template>
	<ConfigSection
		:title="t('views.launcher.searchers.title')"
		:description="t('views.launcher.searchers.description')"
	>
		<div class="flex flex-col gap-4">
			<p class="text-sm text-tx-muted">{{ t('views.launcher.searchers.markerHint') }}</p>

			<p v-if="modelValue.searchers.length === 0" class="text-sm text-tx-muted">
				{{ t('views.launcher.searchers.empty') }}
			</p>

			<ul v-else class="flex flex-col gap-3">
				<li
					v-for="(searcher, index) in modelValue.searchers"
					:key="index"
					class="flex flex-col gap-2 rounded-corner-m border border-ui-border bg-ui-surface/70 p-3"
				>
					<div class="flex flex-wrap items-start gap-2">
						<div class="flex w-28 flex-col gap-1">
							<TextInput
								:model-value="searcher.bang"
								:aria-label="t('views.launcher.searchers.bangLabel')"
								:placeholder="t('views.launcher.searchers.bangPlaceholder')"
								autocapitalize="none"
								:spellcheck="false"
								@update:model-value="(value: string) => setField(index, 'bang', value)"
							/>
							<p v-if="issues[index]?.bang" class="text-xs text-status-error">
								{{ issueText(issues[index]?.bang) }}
							</p>
						</div>
						<TextInput
							class="w-44 flex-1"
							:model-value="searcher.name"
							:aria-label="t('views.launcher.searchers.nameLabel')"
							:placeholder="t('views.launcher.searchers.namePlaceholder')"
							@update:model-value="(value: string) => setField(index, 'name', value)"
						/>
						<ActionButton
							variant="secondary"
							size="sm"
							icon="list-remove"
							:label="t('views.launcher.searchers.remove')"
							@click="remove(index)"
						/>
					</div>
					<div class="flex flex-col gap-1">
						<TextInput
							:model-value="searcher.url"
							:aria-label="t('views.launcher.searchers.urlLabel')"
							:placeholder="t('views.launcher.searchers.urlPlaceholder')"
							autocapitalize="none"
							:spellcheck="false"
							@update:model-value="(value: string) => setField(index, 'url', value)"
						/>
						<p v-if="issues[index]?.url" class="text-xs text-status-error">
							{{ issueText(issues[index]?.url) }}
						</p>
						<p
							v-else-if="searcher.url.trim() !== ''"
							class="break-all text-xs text-tx-muted"
							:title="preview(searcher.url)"
						>
							{{ t('views.launcher.searchers.preview') }} {{ preview(searcher.url) }}
						</p>
					</div>
				</li>
			</ul>

			<ActionButton
				variant="secondary"
				size="sm"
				icon="list-add"
				class="w-fit"
				:label="t('views.launcher.searchers.add')"
				@click="add"
			/>

			<div v-if="defaultOptions.length > 0" class="flex max-w-xs flex-col gap-1">
				<label class="text-sm font-medium text-tx-main" for="launcher-web-default">
					{{ t('views.launcher.searchers.defaultLabel') }}
				</label>
				<SelectField
					v-bind="{ id: 'launcher-web-default' }"
					:model-value="modelValue.default"
					:options="defaultOptions"
					@update:model-value="(value: string) => setDefault(value)"
				/>
				<p class="text-xs text-tx-muted">{{ t('views.launcher.searchers.defaultHint') }}</p>
			</div>
		</div>
	</ConfigSection>
</template>
