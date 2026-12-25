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
import { computed } from 'vue';
import {
	type LauncherWeb,
	resolveSearchTemplate,
	type SearcherFieldIssue,
	validateLauncherSearchers,
} from '@/utils/config-values';

const props = defineProps<{ modelValue: LauncherWeb }>();
const emit = defineEmits<{ 'update:modelValue': [LauncherWeb] }>();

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

/** El primer buscador entero (bang y URL sin problema), o el primero a secas, o ''. */
function firstDefault(searchers: typeof props.modelValue.searchers): string {
	const issues = validateLauncherSearchers(searchers);
	const entero = searchers.find(
		(_searcher, i) => issues[i]?.bang === undefined && issues[i]?.url === undefined
	);
	return entero?.bang ?? searchers[0]?.bang ?? '';
}

/**
 * La fila que lleva el buscador por defecto: la **primera** cuyo bang coincide
 * con `default` sin distinguir mayúsculas, que es como lo resuelve el lanzador.
 * El default se identifica por su fila, no por el texto del bang: así, con dos
 * filas que comparten el bang (un choque a medio resolver), renombrar la fila
 * del default lo mantiene en ella y renombrar la otra no se lo lleva. Devuelve
 * -1 si el default está vacío o no coincide con ninguna fila.
 */
function defaultRowIndex(): number {
	const def = props.modelValue.default;
	if (def === '') return -1;
	return props.modelValue.searchers.findIndex(
		(searcher) => searcher.bang.toLowerCase() === def.toLowerCase()
	);
}

function setField(index: number, field: 'bang' | 'name' | 'url', value: string) {
	const searchers = props.modelValue.searchers.map((searcher, i) =>
		i === index ? { ...searcher, [field]: value } : searcher
	);
	// Al renombrar la fila del default, el default la sigue, para que no quede
	// apuntando a un bang que ya no existe.
	let def = props.modelValue.default;
	if (field === 'bang' && defaultRowIndex() === index) def = value;
	emitWeb({ default: def, searchers });
}

function setDefault(value: string) {
	emitWeb({ ...props.modelValue, default: value });
}

function add() {
	emitWeb({
		...props.modelValue,
		searchers: [...props.modelValue.searchers, { bang: '', name: '', url: '' }],
	});
}

function remove(index: number) {
	const searchers = props.modelValue.searchers.filter((_, i) => i !== index);
	// Al quitar la fila del default, se elige otra entera de las que quedan (o
	// cadena vacía si no queda ninguna), para que el default no quede colgado.
	let def = props.modelValue.default;
	if (defaultRowIndex() === index) def = firstDefault(searchers);
	emitWeb({ default: def, searchers });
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
