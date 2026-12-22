<script lang="ts" setup>
/**
 * Los dos desplegables de las unidades del clima: temperatura y viento.
 *
 * No lee ni escribe nada —de eso se ocupa `useWeatherUnitsSettings`—: recibe la
 * elección y avisa cuando cambia, para poder dibujarlo y probarlo sin tocar la
 * configuración. Las etiquetas de cada opción siguen el idioma de la sesión.
 */
import { useI18n } from '@vasakgroup/tauri-plugin-i18n';
import { ConfigSection, SelectField } from '@vasakgroup/vue-libvasak';
import { computed } from 'vue';
import {
	TEMPERATURE_UNITS,
	type TemperatureUnit,
	type WeatherUnits,
	WIND_SPEED_UNITS,
	type WindSpeedUnit,
} from '@/utils/weather-units';

const props = defineProps<{
	units: WeatherUnits;
	saving: boolean;
	/** Hasta que la lectura inicial termina, los desplegables van bloqueados: un
	 * clic antes de leer podría quedar pisado por el resultado de esa lectura. */
	loaded: boolean;
}>();

const emit = defineEmits<{
	(event: 'update:temperature', unit: TemperatureUnit): void;
	(event: 'update:wind-speed', unit: WindSpeedUnit): void;
}>();

const { t } = useI18n();

const temperatureOptions = computed(() =>
	TEMPERATURE_UNITS.map((unit) => ({ value: unit, label: t(`views.weatherUnits.units.${unit}`) }))
);
const windSpeedOptions = computed(() =>
	WIND_SPEED_UNITS.map((unit) => ({ value: unit, label: t(`views.weatherUnits.units.${unit}`) }))
);

/**
 * `SelectField` escribe con `v-model`; como el guardado es del padre, se lee de
 * las props y cada cambio se avisa por su evento en vez de mutar la prop.
 */
const temperature = computed({
	get: () => props.units.temperature,
	set: (unit: TemperatureUnit) => emit('update:temperature', unit),
});
const windSpeed = computed({
	get: () => props.units.wind_speed,
	set: (unit: WindSpeedUnit) => emit('update:wind-speed', unit),
});
</script>

<template>
	<ConfigSection :title="t('views.weatherUnits.section')">
		<div class="flex items-start justify-between gap-4">
			<p class="text-tx-muted text-xs">{{ t('views.weatherUnits.temperatureHint') }}</p>
			<SelectField
				v-model="temperature"
				:label="t('views.weatherUnits.temperature')"
				:options="temperatureOptions"
				:disabled="!loaded || saving"
				class="w-48 shrink-0"
			/>
		</div>
		<div class="flex items-start justify-between gap-4">
			<p class="text-tx-muted text-xs">{{ t('views.weatherUnits.windSpeedHint') }}</p>
			<SelectField
				v-model="windSpeed"
				:label="t('views.weatherUnits.windSpeed')"
				:options="windSpeedOptions"
				:disabled="!loaded || saving"
				class="w-48 shrink-0"
			/>
		</div>
	</ConfigSection>
</template>
