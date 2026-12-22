<script lang="ts" setup>
/**
 * Los seis prefijos del lanzador, para editarlos.
 *
 * Es presentacional: recibe los prefijos y avisa cuando cambian, igual que el
 * resto de los controles. Quien lo usa (`LauncherView`) se encarga de leerlos y
 * guardarlos en `vasak.conf`.
 *
 * **No comprueba que no choquen.** Esa regla —que dos prefijos no colisionen—
 * vive en el lanzador (`vasak-prism`, en Rust), que es el único lugar por el que
 * pasan todos, incluido el archivo editado a mano. Si acá se repitiera la
 * comprobación habría dos reglas que se separan. La ayuda de abajo lo dice: si
 * dos coinciden, el lanzador usa los de fábrica.
 *
 * Cada campo se queda con un solo carácter: los prefijos del lanzador son de un
 * carácter, así que escribir uno nuevo reemplaza al anterior.
 */

import { useI18n } from '@vasakgroup/tauri-plugin-i18n';
import { ConfigSection, SettingRow, TextInput } from '@vasakgroup/vue-libvasak';
import type { LauncherPrefixes, LauncherPrefixKey } from '@/utils/config-values';

const props = defineProps<{ modelValue: LauncherPrefixes }>();
const emit = defineEmits<{ 'update:modelValue': [LauncherPrefixes] }>();

const { t } = useI18n();

/** Los que toman la consulta entera, en orden. */
const DE_CONSULTA: LauncherPrefixKey[] = ['shell', 'web', 'emoji'];
/** Los que acotan con una letra y un espacio. */
const ACOTAN: LauncherPrefixKey[] = ['apps', 'files', 'windows'];

/**
 * Deja la clave con el último carácter de lo escrito, o vacío.
 *
 * El prefijo es de un carácter: al teclear uno nuevo sobre el anterior se queda
 * el último, que es lo que el campo muestra, así lo guardado y lo visible no se
 * separan. Vacío se permite mientras se escribe —borrar antes de teclear el
 * nuevo—; el lanzador, ante un prefijo vacío, cae a los de fábrica, así que no
 * rompe nada.
 */
function setPrefix(key: LauncherPrefixKey, value: string) {
	const last = [...value].at(-1) ?? '';
	emit('update:modelValue', { ...props.modelValue, [key]: last });
}
</script>

<template>
	<div class="flex flex-col gap-4">
		<ConfigSection
			:title="t('views.launcher.providerPrefixes')"
			:description="t('views.launcher.providerPrefixesHint')"
		>
			<div class="flex flex-col gap-4">
				<SettingRow
					v-for="key in DE_CONSULTA"
					:key="key"
					:label="t(`views.launcher.prefixes.${key}`)"
					:description="t(`views.launcher.hints.${key}`)"
					:control-id="`launcher-${key}`"
				>
					<TextInput
						:id="`launcher-${key}`"
						class="w-16"
						:model-value="modelValue[key]"
						:aria-label="t(`views.launcher.prefixes.${key}`)"
						autocapitalize="none"
						:spellcheck="false"
						@update:model-value="(value: string) => setPrefix(key, value)"
					/>
				</SettingRow>
			</div>
		</ConfigSection>

		<ConfigSection
			:title="t('views.launcher.scopePrefixes')"
			:description="t('views.launcher.scopePrefixesHint')"
		>
			<div class="flex flex-col gap-4">
				<SettingRow
					v-for="key in ACOTAN"
					:key="key"
					:label="t(`views.launcher.prefixes.${key}`)"
					:description="t(`views.launcher.hints.${key}`)"
					:control-id="`launcher-${key}`"
				>
					<TextInput
						:id="`launcher-${key}`"
						class="w-16"
						:model-value="modelValue[key]"
						:aria-label="t(`views.launcher.prefixes.${key}`)"
						autocapitalize="none"
						:spellcheck="false"
						@update:model-value="(value: string) => setPrefix(key, value)"
					/>
				</SettingRow>
			</div>
		</ConfigSection>
	</div>
</template>
