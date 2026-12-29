/** Lo que la pantalla del asistente muestra, derivado de lo que contestan los comandos. */

import type {
	AssistantCapability,
	AssistantMemoryStatus,
	AssistantModel,
	AssistantStatus,
	AssistantUnitState,
} from '@/services/assistant.service';
import type { Decision } from '@/services/permissions.service';

export type ServiceView = 'notInstalled' | 'off' | 'starting' | 'ready' | 'unavailable';

/**
 * El estado del servicio para quien usa el sistema.
 *
 * `status` es `null` mientras el demonio no contesta por D-Bus. Una unidad
 * que debería correr y no corre es «No disponible»: no va a
 * arrancar sola.
 */
export function serviceView(
	unit: AssistantUnitState | null,
	status: AssistantStatus | null
): ServiceView {
	if (!unit?.installed) return 'notInstalled';
	// Apagar desde la pantalla enmascara la unidad: es el apagado normal. Si aún corre, sigue su estado.
	if (!unit.active) return unit.enabled && !unit.masked ? 'unavailable' : 'off';
	if (!status) return 'starting';
	return status.backendAvailable ? 'ready' : 'unavailable';
}

/** Los dominios con consentimiento, en el orden en que se muestran. */
export const CONSENT_DOMAINS = ['mail', 'calendar', 'contacts', 'files', 'web'] as const;

/**
 * El recurso de `vasak-permissions` que enciende y apaga cada dominio, el mismo
 * al que acota el asistente. `null` si un dominio no se puede tocar desde acá.
 */
export const CONSENT_RESOURCE: Record<(typeof CONSENT_DOMAINS)[number], string | null> = {
	mail: 'store.email',
	calendar: 'store.calendar',
	contacts: 'store.contacts',
	files: 'files',
	web: 'web',
};

const NOT_AVAILABLE = (domain: string): AssistantCapability => ({
	domain,
	available: false,
	reason: '',
});

export interface ConsentRow {
	domain: string;
	/** El recurso que enciende/apaga; `null` si la fila no se toca desde el panel. */
	resource: string | null;
	/** La decisión guardada en `vasak-permissions` es «permitido». */
	granted: boolean;
	/** El demonio reporta el dominio como usable (habilidad + almacén + modelo con tools). */
	available: boolean;
	/** Por qué no está disponible aunque esté concedido, tal como lo da el demonio. */
	reason: string;
}

/**
 * Una fila por dominio, siempre las cinco. `granted` sale de la decisión de
 * `vasak-permissions` (independiente del demonio); `available` y `reason`, de lo
 * que el demonio reporta: un dominio puede estar concedido y aún no usable (sin
 * modelo con herramientas, por ejemplo).
 */
export function consentRows(
	capabilities: AssistantCapability[] | null,
	decisions: Record<string, Decision> = {}
): ConsentRow[] {
	return CONSENT_DOMAINS.map((domain) => {
		const cap = capabilities?.find((c) => c.domain === domain) ?? NOT_AVAILABLE(domain);
		const resource = CONSENT_RESOURCE[domain];
		return {
			domain,
			resource,
			granted: resource ? decisions[resource] === 'allowed' : false,
			available: cap.available,
			reason: cap.reason,
		};
	});
}

export type MemoryState = 'unsupported' | 'error' | 'notInstalled' | 'off' | 'ready';

export interface MemoryRow {
	state: MemoryState;
	enabled: boolean;
	available: boolean;
	reason: string;
	bytes: number;
}

/**
 * La fila de memoria. `memory` es `null` si el demonio es viejo y no tiene el
 * método, y `undefined` mientras no se pidió. `readError` es el motivo de una
 * llamada rechazada: es `error` y va en `reason`, distinto de `unsupported`.
 */
export function memoryRow(
	unit: AssistantUnitState | null,
	memory: AssistantMemoryStatus | null | undefined,
	readError = ''
): MemoryRow {
	const empty = { enabled: false, available: false, reason: '', bytes: 0 };
	if (!unit?.installed) return { state: 'notInstalled', ...empty };
	if (!unit.active) return { state: 'off', ...empty };
	if (readError) return { state: 'error', ...empty, reason: readError };
	if (!memory) return { state: 'unsupported', ...empty };
	return { state: 'ready', ...memory };
}

/**
 * El interruptor: si no está disponible pero está encendida, igual se puede apagar.
 * Con el servicio instalado y apagado (`off`) también se puede: encender la memoria lo enciende.
 */
export const canToggleMemory = (row: MemoryRow): boolean =>
	row.state === 'off' || (row.state === 'ready' && (row.available || row.enabled));

/** «Borrar memoria»: hace falta que haya algo para borrar. */
export const canClearMemory = (row: MemoryRow): boolean =>
	row.state === 'ready' && (row.bytes > 0 || row.enabled);

/** Un tamaño legible: «0 B», «1.5 KB», «12 MB». */
export function formatBytes(bytes: number): string {
	const units = ['B', 'KB', 'MB', 'GB', 'TB'];
	let value = Math.max(0, bytes);
	let i = 0;
	while (value >= 1024 && i < units.length - 1) {
		value /= 1024;
		i++;
	}
	const text = i === 0 || value >= 10 ? Math.round(value).toString() : value.toFixed(1);
	return `${text} ${units[i]}`;
}

/** El aviso de que las conversaciones salen del equipo; sale del modelo en uso, no del borrador. */
export function remoteNotice(model: AssistantModel | null): { host: string } | null {
	return model && !model.local ? { host: model.host } : null;
}
