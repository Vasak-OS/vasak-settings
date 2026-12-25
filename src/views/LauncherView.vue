<script lang="ts" setup>
/**
 * La configuración del lanzador (`vasak-prism`): prefijos, fragmentos y
 * buscadores web.
 *
 * Edita tres secciones de `vasak.conf`: `launcher.prefixes` —los prefijos con
 * que el lanzador decide a qué proveedor va lo escrito—, `launcher.snippets`
 * —los fragmentos de texto que expanden un disparador— y `launcher.web` —los
 * buscadores web con su bang y la URL con `%s`—. El lanzador los lee de las
 * mismas claves; esta pantalla sólo los escribe.
 *
 * Al guardar se relee la configuración y se conserva el resto (`...previous`),
 * como en el resto de las pantallas: `writeConfig` escribe el objeto tal cual.
 * Las dos secciones se escriben sobre la misma copia recién leída, una tras
 * otra, y cada `write` conserva el resto de `launcher`.
 *
 * La regla de que dos prefijos no choquen **no está acá**: vive en el lanzador,
 * en Rust, que es por donde pasan todos. Si dos coinciden, el lanzador usa los
 * de fábrica; la ayuda del formulario lo dice.
 */
import { readConfig, useConfigStore, writeConfig } from '@vasakgroup/plugin-config-manager';
import { useI18n } from '@vasakgroup/tauri-plugin-i18n';
import { AlertMessage, EmptyState, PageHeader } from '@vasakgroup/vue-libvasak';
import { computed, onMounted, ref } from 'vue';
import LauncherPrefixes from '@/components/launcher/LauncherPrefixes.vue';
import LauncherSearchers from '@/components/launcher/LauncherSearchers.vue';
import LauncherSnippets from '@/components/launcher/LauncherSnippets.vue';
import {
	DEFAULT_LAUNCHER_PREFIXES,
	DEFAULT_LAUNCHER_SNIPPETS,
	DEFAULT_LAUNCHER_WEB,
	type LauncherPrefixes as LauncherPrefixesModel,
	type LauncherSnippets as LauncherSnippetsModel,
	type LauncherWeb as LauncherWebModel,
	launcherSearchersHaveErrors,
	readLauncherPrefixes,
	readLauncherSnippets,
	readLauncherWeb,
	validateLauncherSearchers,
	writeLauncherPrefixes,
	writeLauncherSnippets,
	writeLauncherWeb,
} from '@/utils/config-values';

const { t } = useI18n();

const configStore = ref<any>(null);
const loading = ref(true);
const loaded = ref(false);
const saving = ref(false);
const error = ref('');
const successMessage = ref('');
let successTimer: ReturnType<typeof setTimeout> | undefined;

const prefixes = ref<LauncherPrefixesModel>({ ...DEFAULT_LAUNCHER_PREFIXES });
const snippets = ref<LauncherSnippetsModel>([...DEFAULT_LAUNCHER_SNIPPETS]);
const web = ref<LauncherWebModel>({
	default: DEFAULT_LAUNCHER_WEB.default,
	searchers: DEFAULT_LAUNCHER_WEB.searchers.map((searcher) => ({ ...searcher })),
});

// Con algún buscador roto (bang vacío, repetido, URL sin http(s) o sin `%s`) no
// se habilita Aplicar: guardar lo escribiría y el lanzador saltearía lo malo,
// que no es lo que el usuario ve en pantalla. El resto de las secciones no
// bloquea; sólo los buscadores validan antes de guardar.
const searchersInvalid = computed(() =>
	launcherSearchersHaveErrors(validateLauncherSearchers(web.value.searchers))
);

onMounted(async () => {
	try {
		configStore.value = useConfigStore();
		await configStore.value.loadConfig();
		const vskConfig = await readConfig();
		prefixes.value = readLauncherPrefixes(vskConfig);
		snippets.value = readLauncherSnippets(vskConfig);
		web.value = readLauncherWeb(vskConfig);
		// Sólo con la carga hecha se habilita Aplicar: si falla, el formulario
		// se queda con los de fábrica y escribirlos pisaría los prefijos reales.
		loaded.value = true;
	} catch (err) {
		error.value = t('views.launcher.errorLoading').replace('{0}', String(err));
	} finally {
		loading.value = false;
	}
});

const saveConfig = async () => {
	saving.value = true;
	error.value = '';
	successMessage.value = '';

	try {
		// Se relee justo antes de escribir, no se guarda la copia de la carga:
		// entre medio pudieron cambiar claves que esta pantalla no edita, y
		// `writeConfig` escribe el objeto tal cual. `writeLauncherPrefixes`
		// conserva el resto sobre la copia fresca.
		const latest = await readConfig();
		if (!latest) throw new Error('configuración no disponible');

		writeLauncherPrefixes(latest as unknown as Record<string, unknown>, prefixes.value);
		writeLauncherSnippets(latest as unknown as Record<string, unknown>, snippets.value);
		writeLauncherWeb(latest as unknown as Record<string, unknown>, web.value);
		await writeConfig(latest);

		// El lanzador relee los prefijos en su próxima sesión: un cambio vale la
		// vez siguiente que se abre, como las secciones de la configuración.
		successMessage.value = t('views.launcher.saved');
		// Dos guardados seguidos no deben dejar dos relojes: el viejo borraría el
		// aviso del nuevo antes de tiempo.
		clearTimeout(successTimer);
		successTimer = setTimeout(() => {
			successMessage.value = '';
		}, 3000);
	} catch (err) {
		error.value = t('views.launcher.errorSaving').replace('{0}', String(err));
	} finally {
		saving.value = false;
	}
};
</script>

<template>
	<div class="flex min-h-full flex-col gap-4">
		<PageHeader
			size="lg"
			:eyebrow="t('sidebar.general')"
			:title="t('views.launcher.title')"
			:description="t('views.launcher.description')"
		>
			<template #actions>
				<button
					v-if="!loading"
					type="button"
					class="w-fit rounded-corner-m border border-ui-border bg-ui-surface/70 px-4 py-2 text-sm font-medium hover:bg-ui-surface disabled:opacity-50"
					:disabled="saving || !loaded || searchersInvalid"
					@click="saveConfig"
				>
					{{ saving ? t('common.saving') : t('views.launcher.applyChanges') }}
				</button>
			</template>
		</PageHeader>

		<EmptyState icon="" size="sm" bordered v-if="loading" :title="t('views.launcher.loading')" />

		<div v-else class="flex flex-col gap-4 pb-4">
			<AlertMessage v-if="error" tone="error">{{ error }}</AlertMessage>

			<!-- Sin carga lograda no se muestra el editor: evita ofrecer los de
			     fábrica como si fueran los guardados y guardarlos sin querer. -->
			<template v-if="loaded">
				<AlertMessage v-if="successMessage" tone="success">{{ successMessage }}</AlertMessage>

				<AlertMessage tone="info">{{ t('views.launcher.collisionHint') }}</AlertMessage>

				<LauncherPrefixes v-model="prefixes" />
				<LauncherSearchers v-model="web" />
				<LauncherSnippets v-model="snippets" />
			</template>
		</div>
	</div>
</template>
