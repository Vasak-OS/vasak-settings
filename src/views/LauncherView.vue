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
	launcherWebEquals,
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
// La config web tal como se cargó, para no reescribirla si el usuario no la
// tocó: guardar un cambio de prefijo o de fragmento no debe pisar los buscadores
// guardados con el borrador normalizado del editor.
const loadedWeb = ref<LauncherWebModel | null>(null);

function cloneWeb(value: LauncherWebModel): LauncherWebModel {
	return {
		default: value.default,
		searchers: value.searchers.map((searcher) => ({ ...searcher })),
	};
}

/** El usuario editó la sección web (difiere de lo que se cargó). */
const webChanged = computed(
	() => loadedWeb.value !== null && !launcherWebEquals(web.value, loadedWeb.value)
);

/** Hay un buscador roto en una edición web real (bang vacío/repetido, URL sin http(s) o sin `%s`). */
const webHasErrors = computed(() =>
	launcherSearchersHaveErrors(validateLauncherSearchers(web.value.searchers))
);

// Sólo se bloquea Aplicar por un buscador roto cuando el usuario **editó** la
// sección web: un error que ya venía en el archivo (p. ej. una URL sin `%s`) no
// debe trabar guardar un cambio de prefijo o de fragmento que no toca la web.
const searchersInvalid = computed(() => webChanged.value && webHasErrors.value);

onMounted(async () => {
	try {
		configStore.value = useConfigStore();
		await configStore.value.loadConfig();
		const vskConfig = await readConfig();
		prefixes.value = readLauncherPrefixes(vskConfig);
		snippets.value = readLauncherSnippets(vskConfig);
		web.value = readLauncherWeb(vskConfig);
		loadedWeb.value = cloneWeb(web.value);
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

		// Se congela el borrador web que se va a enviar, antes de validar y
		// serializar: el editor sigue habilitado durante la escritura, y una
		// edición posterior (durante el `await writeConfig`) no debe colarse en lo
		// que se guarda ni en la nueva base. Lo que se valida, lo que se escribe y
		// lo que pasa a ser base es este mismo snapshot.
		const submittedWeb = cloneWeb(web.value);
		const wroteWeb = loadedWeb.value !== null && !launcherWebEquals(submittedWeb, loadedWeb.value);

		// Se revalida el snapshot enviado, no sólo lo que había al apretar Aplicar:
		// entre el `await` de la relectura y acá el usuario pudo dejarlo roto.
		if (
			wroteWeb &&
			launcherSearchersHaveErrors(validateLauncherSearchers(submittedWeb.searchers))
		) {
			error.value = t('views.launcher.searchers.invalidOnSave');
			return;
		}

		writeLauncherPrefixes(latest as unknown as Record<string, unknown>, prefixes.value);
		writeLauncherSnippets(latest as unknown as Record<string, unknown>, snippets.value);
		// La sección web se escribe sólo si el usuario la tocó: si no, se deja en
		// el archivo tal como estaba (la relectura fresca la conserva), sin pisarla
		// con el borrador normalizado del editor.
		if (wroteWeb) {
			writeLauncherWeb(latest as unknown as Record<string, unknown>, submittedWeb);
		}
		await writeConfig(latest);
		// La base avanza sólo al snapshot efectivamente escrito, y sólo si se
		// escribió la web: las ediciones hechas durante la escritura siguen
		// pendientes para el próximo Aplicar.
		if (wroteWeb) loadedWeb.value = submittedWeb;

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
