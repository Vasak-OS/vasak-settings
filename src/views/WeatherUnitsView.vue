<script setup lang="ts">
/**
 * «Unidades del clima»: en qué unidad muestra el widget de clima del escritorio
 * la temperatura y el viento (vasak-desktop#340).
 *
 * Es un ajuste de formato, como la fecha y el idioma: por eso vive en Sistema,
 * no en un panel propio del widget. Guarda al elegir —no hay botón de aplicar— y
 * el escritorio reacciona en vivo: el config-manager emite `config-changed` y el
 * clima vuelve a pedir el pronóstico en la unidad nueva.
 */
import { useI18n } from '@vasakgroup/tauri-plugin-i18n';
import { AlertMessage, PageHeader, Panel } from '@vasakgroup/vue-libvasak';
import { onMounted } from 'vue';
import WeatherUnitsControls from '@/components/weather/WeatherUnitsControls.vue';
import { useWeatherUnitsSettings } from '@/composables/useWeatherUnitsSettings';

const { t } = useI18n();
const { units, loaded, saving, error, load, setTemperature, setWindSpeed } =
	useWeatherUnitsSettings();

onMounted(load);
</script>

<template>
	<div class="flex min-h-full min-w-0 flex-col gap-4 pb-4">
		<PageHeader
			size="lg"
			:eyebrow="t('sidebar.system')"
			:title="t('views.weatherUnits.title')"
			:description="t('views.weatherUnits.description')"
		/>

		<AlertMessage v-if="error" tone="error">{{ error }}</AlertMessage>

		<Panel as="section">
			<WeatherUnitsControls
				:units="units"
				:saving="saving"
				:loaded="loaded"
				@update:temperature="setTemperature"
				@update:wind-speed="setWindSpeed"
			/>
		</Panel>
	</div>
</template>
