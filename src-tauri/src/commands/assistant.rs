//! La pantalla «Asistente»: Lince, el asistente residente de VasakOS
//! (`vasak-assistant`).
//!
//! Dos mitades. La unidad de systemd del usuario (instalada, encendida,
//! enmascarada) se maneja con `systemctl --user`; el estado del servicio, sus
//! capacidades, los modelos y la clave del proveedor remoto se piden por el bus
//! de **sesión**.
//!
//! **Sobre el contrato.** Los tipos del cable vienen del crate
//! `vasak-assistant-protocol`, que deriva `Type` del zvariant de zbus 5
//! (vasak-settings#195): un campo renombrado en el servicio deja de compilar acá
//! en vez de volverse en silencio una respuesta que nadie entiende. Por eso estas
//! llamadas van por una conexión zbus 5 (`zbus5`), aparte de la zbus 4 del resto
//! de la app. Hacia la ventana, una función pura `*_from_contract` arma la vista
//! con los campos en el camelCase que espera el frontend.
//!
//! **Sobre el dueño del nombre.** Antes de cada llamada se comprueba que quien
//! tiene `ar.net.vasak.os.Assistant` sea el proceso principal (`MainPID`) de
//! `vasak-assistant.service`, que corra `/usr/bin/vasak-assistant` y que esté en
//! el cgroup exacto de esa unidad (vasak-assistant#5), y la llamada va a su
//! nombre único, no al conocido: así
//! un impostor que tome el nombre después de la comprobación no recibe nada —
//! sobre todo, no recibe la clave.

use std::os::fd::{AsFd, AsRawFd, BorrowedFd};
use std::os::unix::fs::MetadataExt;
use std::path::Path;
use std::process::{Command, Stdio};
use std::sync::atomic::{AtomicBool, Ordering};
use std::time::Duration;

use serde::{Deserialize, Serialize};
use vasak_assistant_protocol::{Capability, MemoryStatus, ModelInfo, ServiceStatus};
use zbus5::zvariant::{DeserializeDict, OwnedFd, Type};
use zbus5::Connection;

use crate::commands::idle::{systemctl, systemctl_failure_line};
use crate::commands::night_light_service::is_missing_unit;
use crate::logger::{log_debug, log_error, log_warning};

const SERVICE: &str = "ar.net.vasak.os.Assistant";
const PATH: &str = "/ar/net/vasak/os/Assistant";
const UNIT: &str = "vasak-assistant.service";
const ASSISTANT_EXE: &str = "/usr/bin/vasak-assistant";
const ERROR_PREFIX: &str = "ar.net.vasak.os.Assistant.Error.";
const UNKNOWN_METHOD: &str = "org.freedesktop.DBus.Error.UnknownMethod";
const NAME_HAS_NO_OWNER: &str = "org.freedesktop.DBus.Error.NameHasNoOwner";
const SERVICE_UNKNOWN: &str = "org.freedesktop.DBus.Error.ServiceUnknown";
// El nombre con el que el *dispatch* de zbus rechaza, antes de correr el método,
// un cuerpo cuya firma no encaja con la del método (p. ej. llamarlo con más
// campos de los que declara). Es la cara servidor del desajuste de aridad con un
// daemon viejo; no es un error del asistente (su método ni llegó a correr).
const ZBUS_DISPATCH_ERROR: &str = "org.freedesktop.zbus.Error";
// Sufijo de `ERROR_PREFIX`; no es `org.freedesktop.DBus.Error.AccessDenied`.
const ASSISTANT_ACCESS_DENIED: &str = "AccessDenied";

pub const MAX_PROVIDER_URL_BYTES: usize = 2048;
pub const MAX_PROVIDER_KEY_BYTES: usize = 4096;

// ── Tipos ─────────────────────────────────────────────────────────────────────

/// El proveedor guardado por el servicio, sin secretos.
///
/// `auth_method` dice cómo se autentica el proveedor remoto: `api_key` (la clave
/// en el llavero) u `oauth` (el login web de Claude, #75). Con un daemon viejo,
/// que no lo informa (`GetProvider` de 4 campos), vuelve vacío.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct AssistantProvider {
    pub backend: String,
    pub url: String,
    pub model: String,
    pub allow_remote: bool,
    pub auth_method: String,
}

/// El alcance fino del asistente tal cual lo guarda el demonio (`scope.json`):
/// qué datos comparte con un proveedor remoto, las carpetas y sitios que puede
/// leer, y el alcance de los logs (si lee el journal del sistema y qué unidades).
/// Mismo orden que la firma D-Bus `bbbbbbbbbasasas`.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct AssistantScope {
    pub share_memory: bool,
    pub share_mail: bool,
    pub share_calendar: bool,
    pub share_contacts: bool,
    pub share_files: bool,
    /// Si los logs se envían a un proveedor remoto (`share_logs_with_remote`).
    pub share_logs: bool,
    /// Si Lince puede leer el journal del sistema (`logs_allow_system`); más
    /// sensible que el de usuario.
    pub logs_allow_system: bool,
    /// Si el estado del sistema se envía a un proveedor remoto
    /// (`share_status_with_remote`).
    pub share_status: bool,
    /// Si la salud del sistema (unidades fallidas y crashes, con rutas de
    /// ejecutables) se envía a un proveedor remoto (`share_diagnostics_with_remote`).
    pub share_diagnostics: bool,
    pub files_roots: Vec<String>,
    pub web_allowed_hosts: Vec<String>,
    /// Las unidades a las que se acota la consulta de logs; vacío = journal de
    /// usuario completo.
    pub logs_allowed_units: Vec<String>,
}

/// Cómo está la unidad de usuario del asistente.
#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct AssistantUnitState {
    pub installed: bool,
    pub enabled: bool,
    pub active: bool,
    pub masked: bool,
}

/// La vista del modelo hacia la ventana, armada desde [`ModelInfo`] con
/// `model_view_from_contract`. Los campos son de una palabra: en camelCase o en
/// snake_case se serializan igual.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct AssistantModel {
    pub provider: String,
    pub name: String,
    pub local: bool,
    pub host: String,
}

/// La vista del estado hacia la ventana, armada desde [`ServiceStatus`] con
/// `status_view_from_contract`. El único campo que cambia de forma hacia la
/// ventana es `backend_available` → `backendAvailable`.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct AssistantStatus {
    pub backend_available: bool,
    pub reason: String,
    pub model: AssistantModel,
    pub conversations: u32,
}

/// La vista de una capacidad hacia la ventana, armada desde [`Capability`] con
/// `capability_view_from_contract`.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct AssistantCapability {
    pub domain: String,
    pub available: bool,
    pub reason: String,
}

/// La vista del estado de la memoria hacia la ventana, armada desde
/// [`MemoryStatus`] con `memory_view_from_contract`. `bytes` va como número: el
/// tamaño de una base en disco no se acerca a 2^53.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct AssistantMemoryStatus {
    pub enabled: bool,
    pub available: bool,
    pub reason: String,
    pub bytes: u64,
}

// ── Vista desde el contrato ─────────────────────────────────────────────────────
//
// Los tipos del cable los fija `vasak-assistant-protocol`; estas funciones puras
// los pasan a la vista que ve la ventana (camelCase), sin tocar el bus. Es el
// mismo patrón que `screen_time.rs`: entra el tipo del contrato, sale la vista.

/// La vista del modelo desde el [`ModelInfo`] del contrato.
pub fn model_view_from_contract(model: ModelInfo) -> AssistantModel {
    AssistantModel {
        provider: model.provider,
        name: model.name,
        local: model.local,
        host: model.host,
    }
}

/// La vista del estado desde el [`ServiceStatus`] del contrato.
pub fn status_view_from_contract(status: ServiceStatus) -> AssistantStatus {
    AssistantStatus {
        backend_available: status.backend_available,
        reason: status.reason,
        model: model_view_from_contract(status.model),
        conversations: status.conversations,
    }
}

/// La vista de una capacidad desde el [`Capability`] del contrato.
pub fn capability_view_from_contract(capability: Capability) -> AssistantCapability {
    AssistantCapability {
        domain: capability.domain,
        available: capability.available,
        reason: capability.reason,
    }
}

/// La vista del estado de la memoria desde el [`MemoryStatus`] del contrato.
pub fn memory_view_from_contract(status: MemoryStatus) -> AssistantMemoryStatus {
    AssistantMemoryStatus {
        enabled: status.enabled,
        available: status.available,
        reason: status.reason,
        bytes: status.bytes,
    }
}

// ── Funciones puras ───────────────────────────────────────────────────────────

/// Lee la salida de `systemctl show -p LoadState,ActiveState,UnitFileState`.
pub fn parse_unit_state(output: &str) -> AssistantUnitState {
    let mut load = "";
    let mut active = "";
    let mut file = "";
    for line in output.lines() {
        match line.trim().split_once('=') {
            Some(("LoadState", v)) => load = v,
            Some(("ActiveState", v)) => active = v,
            Some(("UnitFileState", v)) => file = v,
            _ => {}
        }
    }
    let masked = load == "masked" || file == "masked";
    AssistantUnitState {
        installed: !load.is_empty() && load != "not-found",
        enabled: !masked && file.starts_with("enabled"),
        active: active == "active" || active == "reloading" || active == "activating",
        masked,
    }
}

/// Los `systemctl --user` para encender o apagar el asistente, en orden.
///
/// Apagar termina en `mask`: sin eso, la activación por D-Bus lo resucita la
/// próxima vez que algo le hable al nombre.
pub fn service_steps(enabled: bool) -> Vec<Vec<&'static str>> {
    if enabled {
        vec![vec!["unmask", UNIT], vec!["enable", "--now", UNIT]]
    } else {
        vec![vec!["disable", "--now", UNIT], vec!["mask", UNIT]]
    }
}

/// Si el `/proc/<pid>/cgroup` tiene la línea `0::` exacta de la unidad del
/// asistente en el gestor de usuario de `uid`. Comparar el sufijo no alcanza:
/// `app.slice` es del usuario y cualquiera crea ahí un subcgroup con ese nombre.
fn cgroup_is_assistant_unit(cgroup: &str, uid: u32) -> bool {
    let expected = format!("/user.slice/user-{uid}.slice/user@{uid}.service/app.slice/{UNIT}");
    cgroup
        .lines()
        .any(|line| line.strip_prefix("0::") == Some(expected.as_str()))
}

/// Si el proceso `pid`, dueño del nombre, es el asistente: el `MainPID` de la
/// unidad (0 si está detenida o enmascarada), corriendo `/usr/bin/vasak-assistant`
/// y en el cgroup exacto de la unidad del usuario `uid`.
///
/// Tras actualizar el paquete, `/proc/<pid>/exe` dice
/// `/usr/bin/vasak-assistant (deleted)`: se rechaza a propósito (no hay forma
/// de distinguir ese binario viejo de otro cualquiera) y la persona reinicia el
/// servicio.
///
/// `owner_alive` es la última guarda: el pidfd del dueño confirma que su `pid`
/// no se recicló mientras se leía `/proc/<pid>`. Sin eso, un proceso que muere
/// y cuyo `pid` hereda el demonio legítimo haría pasar el chequeo contra el
/// proceso equivocado (#196).
#[cfg(test)]
pub fn owner_is_assistant(
    pid: u32,
    main_pid: u32,
    exe: &Path,
    cgroup: &str,
    uid: u32,
    owner_alive: bool,
) -> bool {
    owner_rejection(pid, main_pid, exe, cgroup, uid, owner_alive).is_none()
}

/// Por qué el dueño `pid` no es el asistente (ver `owner_is_assistant`), o
/// `None` si lo es. Frases fijas: ni el cgroup ni el ejecutable van al registro.
pub fn owner_rejection(
    pid: u32,
    main_pid: u32,
    exe: &Path,
    cgroup: &str,
    uid: u32,
    owner_alive: bool,
) -> Option<&'static str> {
    if main_pid == 0 {
        Some("la unidad no tiene MainPID (detenida o enmascarada)")
    } else if pid != main_pid {
        Some("el pid no es el MainPID de la unidad")
    } else if exe != Path::new(ASSISTANT_EXE) {
        Some("el ejecutable no es /usr/bin/vasak-assistant")
    } else if !cgroup_is_assistant_unit(cgroup, uid) {
        Some("el proceso no está en el cgroup de la unidad")
    } else if !owner_alive {
        Some("el pidfd del dueño ya no apunta a un proceso vivo")
    } else {
        None
    }
}

/// Valida la dirección de un proveedor y la devuelve recortada.
pub fn validate_provider_url(url: &str) -> Result<&str, String> {
    let url = url.trim();
    if url.is_empty() {
        return Err("Falta la dirección del proveedor.".into());
    }
    if url.len() > MAX_PROVIDER_URL_BYTES {
        return Err(format!(
            "La dirección del proveedor no puede pasar de {MAX_PROVIDER_URL_BYTES} caracteres."
        ));
    }
    let parsed =
        url::Url::parse(url).map_err(|_| "La dirección del proveedor no es válida.".to_string())?;
    if !matches!(parsed.scheme(), "http" | "https") {
        return Err("La dirección del proveedor tiene que empezar con http:// o https://.".into());
    }
    // La misma regla que el demonio (`config::is_local`): en claro, sólo a la
    // propia máquina; un nombre que resuelva a loopback igual cuenta como remoto.
    if parsed.scheme() == "http" && !is_loopback_host(&parsed) {
        return Err(
            "Un proveedor remoto tiene que usar https://; http:// sólo vale para esta computadora (localhost)."
                .into(),
        );
    }
    if !parsed.username().is_empty() || parsed.password().is_some() {
        return Err(
            "La dirección del proveedor no puede llevar usuario ni contraseña: la clave va aparte."
                .into(),
        );
    }
    Ok(url)
}

fn is_loopback_host(url: &url::Url) -> bool {
    match url.host() {
        Some(url::Host::Domain(domain)) => domain.eq_ignore_ascii_case("localhost"),
        Some(url::Host::Ipv4(ip)) => ip.is_loopback(),
        Some(url::Host::Ipv6(ip)) => ip.is_loopback(),
        None => false,
    }
}

pub const MAX_PROVIDER_MODEL_BYTES: usize = 256;
const KNOWN_BACKENDS: [&str; 3] = ["ollama", "openai", "anthropic"];

/// Valida `backend` y `model` y los devuelve recortados. Vacío vale (campo
/// omitido); el servicio decide el resto.
pub fn validate_provider_fields<'a>(
    backend: &'a str,
    model: &'a str,
) -> Result<(&'a str, &'a str), String> {
    let (backend, model) = (backend.trim(), model.trim());
    if !backend.is_empty() && !KNOWN_BACKENDS.contains(&backend) {
        return Err("El tipo de proveedor no es válido.".into());
    }
    if model.len() > MAX_PROVIDER_MODEL_BYTES {
        return Err(format!(
            "El nombre del modelo no puede pasar de {MAX_PROVIDER_MODEL_BYTES} bytes."
        ));
    }
    if model.chars().any(char::is_control) {
        return Err("El nombre del modelo tiene caracteres no válidos.".into());
    }
    Ok((backend, model))
}

const KNOWN_AUTH_METHODS: [&str; 2] = ["api_key", "oauth"];

/// Valida el método de autenticación del proveedor y lo devuelve recortado. Sólo
/// los dos que entiende el servicio: `api_key` (la clave en el llavero) u `oauth`
/// (el login web de Claude). Cualquier otra cosa —vacío incluido— es error: el
/// panel siempre elige uno de los dos, así que al servicio nunca le llega un
/// método ambiguo.
pub fn validate_auth_method(auth_method: &str) -> Result<&str, String> {
    let auth_method = auth_method.trim();
    if !KNOWN_AUTH_METHODS.contains(&auth_method) {
        return Err("El método de autenticación no es válido.".into());
    }
    Ok(auth_method)
}

/// Valida la clave del proveedor y la devuelve recortada. Ningún mensaje de
/// error la incluye.
pub fn validate_provider_key(key: &str) -> Result<&str, String> {
    let key = key.trim();
    if key.is_empty() {
        return Err("Falta la clave del proveedor.".into());
    }
    if key.len() > MAX_PROVIDER_KEY_BYTES {
        return Err(format!(
            "La clave del proveedor no puede pasar de {MAX_PROVIDER_KEY_BYTES} bytes."
        ));
    }
    if key.chars().any(char::is_control) {
        return Err("La clave del proveedor tiene caracteres no válidos.".into());
    }
    Ok(key)
}

/// Un error de D-Bus, por nombre y descripción, en palabras para la ventana.
pub fn describe_service_error(name: &str, description: Option<&str>) -> String {
    let description = description.map(str::trim).filter(|d| !d.is_empty());
    if let Some(kind) = name.strip_prefix(ERROR_PREFIX) {
        if kind == ASSISTANT_ACCESS_DENIED {
            return "El asistente no le permite esta operación a esta aplicación.".into();
        }
        return description
            .map(str::to_owned)
            .unwrap_or_else(|| format!("El asistente devolvió un error ({kind})."));
    }
    if name == NAME_HAS_NO_OWNER || name == SERVICE_UNKNOWN {
        return "El asistente no está en ejecución.".into();
    }
    match description {
        Some(d) => format!("No se pudo hablar con el asistente: {d}"),
        None => format!("No se pudo hablar con el asistente ({name})."),
    }
}

/// El error de `SetProviderKey` en una frase fija, sólo por su nombre. La
/// descripción del servicio no se reenvía: podría traer la clave escapada,
/// truncada o partida, y tacharla no alcanza.
pub fn describe_set_key_error(name: &str) -> String {
    match name.strip_prefix(ERROR_PREFIX) {
        Some("Unavailable") => {
            "El asistente no puede guardar la clave ahora (llavero bloqueado o no disponible)."
                .into()
        }
        Some("InvalidArgs") => "La dirección o la clave no son válidas.".into(),
        Some(_) => "El asistente no pudo guardar la clave.".into(),
        None => describe_service_error(name, None),
    }
}

/// El error de `SetProvider` en una frase fija, sólo por su nombre. El motivo
/// que da el servicio no se reenvía: el contrato dice que no lleva secretos,
/// pero la frase fija no depende de eso.
pub fn describe_set_provider_error(name: &str) -> String {
    match name.strip_prefix(ERROR_PREFIX) {
        Some("InvalidArgs") => {
            "El asistente rechazó el proveedor: revisá la dirección, el modelo y el permiso para proveedores remotos."
                .into()
        }
        Some("Unavailable") => "El asistente no puede guardar el proveedor ahora.".into(),
        Some(ASSISTANT_ACCESS_DENIED) => {
            "El asistente no le permite esta operación a esta aplicación.".into()
        }
        Some(_) => "El asistente no pudo guardar el proveedor.".into(),
        None => describe_service_error(name, None),
    }
}

/// El error de `SetScope` en palabras para la ventana.
pub fn describe_set_scope_error(name: &str) -> String {
    match name.strip_prefix(ERROR_PREFIX) {
        Some("InvalidArgs") => {
            "El asistente rechazó el alcance: revisá las carpetas y los sitios.".into()
        }
        Some("Unavailable") => "El asistente no puede guardar el alcance ahora.".into(),
        Some(ASSISTANT_ACCESS_DENIED) => {
            "El asistente no le permite esta operación a esta aplicación.".into()
        }
        Some(_) => "El asistente no pudo guardar el alcance.".into(),
        None => describe_service_error(name, None),
    }
}

// ── Líneas del registro ───────────────────────────────────────────────────────
//
// Todo lo que va al registro sale de acá. Ninguna recibe la clave, la
// descripción de un error del servicio (podría traerla) ni una dirección
// entera: de una dirección, sólo su origen.

/// El origen de una dirección (`https://host:puerto`), sin usuario, clave,
/// ruta, consulta ni fragmento.
pub fn url_origin(url: &str) -> String {
    match url::Url::parse(url.trim()) {
        Ok(parsed) if parsed.has_host() => parsed.origin().ascii_serialization(),
        _ => "<dirección no válida>".into(),
    }
}

/// El método, con el origen de la dirección si la llamada lleva una.
pub fn call_label(method: &str, url: Option<&str>) -> String {
    match url {
        Some(url) => format!("{method} ({})", url_origin(url)),
        None => method.to_string(),
    }
}

/// Una llamada que salió bien (nivel debug).
pub fn call_ok_line(label: &str) -> String {
    format!("vasak-assistant: {label}: bien")
}

/// Un error de D-Bus. `name` es el nombre del error; `None` si zbus falló sin
/// nombre de error de D-Bus (de ese error no se copia el texto).
pub fn dbus_error_line(label: &str, name: Option<&str>) -> String {
    let name = name.unwrap_or("error de zbus sin nombre de error de D-Bus");
    format!("vasak-assistant: {label} falló: {name}")
}

/// `UnknownMethod` (servicio viejo) o `AccessDenied` (llamador confinado).
pub fn dbus_notice_line(label: &str, name: &str) -> String {
    format!("vasak-assistant: {label}: el servicio respondió {name}")
}

/// Un desajuste de firma con un servicio viejo: el método existe pero con otra
/// aridad, así que se reintenta con la forma vieja. No es un error (se recupera):
/// va como aviso, no como error.
pub fn old_signature_line(label: &str) -> String {
    format!("vasak-assistant: {label}: el servicio usa una firma vieja; se reintenta con la forma vieja")
}

/// El login web (`ant auth login`) salió con error. Sólo el código de salida:
/// nunca el stdout/stderr de `ant`, que podría traer datos de la sesión.
pub fn login_exit_line(code: Option<i32>) -> String {
    match code {
        Some(code) => format!("vasak-assistant: ant auth login salió con error (código {code})"),
        None => "vasak-assistant: ant auth login terminó por una señal".into(),
    }
}

/// No está la CLI `ant`: el login web no está disponible.
pub fn login_missing_line() -> String {
    "vasak-assistant: ant auth login: falta /usr/bin/ant (anthropic-cli-bin)".into()
}

/// `ant` no se pudo ejecutar por un error del SO distinto de «no está». Sólo la
/// clase del error, nunca su texto.
pub fn login_spawn_error_line(kind: std::io::ErrorKind) -> String {
    format!("vasak-assistant: ant auth login no se pudo ejecutar: {kind:?}")
}

/// El login web no terminó dentro del plazo y se canceló.
pub fn login_timeout_line() -> String {
    "vasak-assistant: ant auth login: no terminó dentro del plazo; se canceló".into()
}

/// `verify_owner` rechazó al dueño del nombre.
pub fn owner_rejected_line(pid: u32, reason: &str) -> String {
    format!(
        "vasak-assistant: el nombre {SERVICE} lo tiene el pid {pid}, que no es de {UNIT}: {reason}"
    )
}

/// Si el error de D-Bus es un aviso y no un error: `UnknownMethod` o
/// `AccessDenied` del asistente.
pub fn is_notice_error(name: &str) -> bool {
    name == UNKNOWN_METHOD || name.strip_prefix(ERROR_PREFIX) == Some(ASSISTANT_ACCESS_DENIED)
}

// ── Pegamento: systemctl ──────────────────────────────────────────────────────

/// `systemctl --user show <unidad> <args>`, con la salida.
fn show_unit(args: &[&str]) -> Result<String, String> {
    let output = Command::new("systemctl")
        .args(["--user", "show", UNIT])
        .args(args)
        .output()
        .map_err(|e| format!("No se pudo ejecutar systemctl: {e}"))?;
    if !output.status.success() {
        let stderr = String::from_utf8_lossy(&output.stderr);
        let mut full = vec!["show", UNIT];
        full.extend_from_slice(args);
        log_error(&systemctl_failure_line(
            &full,
            output.status.code(),
            stderr.trim(),
        ));
        return Err(format!(
            "No se pudo leer el estado del asistente: {}",
            stderr.trim()
        ));
    }
    Ok(String::from_utf8_lossy(&output.stdout).into_owned())
}

fn read_unit_state() -> Result<AssistantUnitState, String> {
    show_unit(&["-p", "LoadState,ActiveState,UnitFileState"]).map(|out| parse_unit_state(&out))
}

/// El `MainPID` de la unidad; 0 si está detenida, enmascarada o no se entiende.
fn read_main_pid() -> Result<u32, String> {
    show_unit(&["-p", "MainPID", "--value"]).map(|out| out.trim().parse().unwrap_or(0))
}

fn apply_service_steps(enabled: bool) -> Result<AssistantUnitState, String> {
    for args in service_steps(enabled) {
        match systemctl(&args) {
            // Apagar un asistente que no está instalado no es un error.
            Err(error) if !enabled && is_missing_unit(&error) => {}
            result => result?,
        }
    }
    read_unit_state()
}

/// `systemctl` bloquea: fuera del hilo de la ventana y del runtime.
async fn blocking<T: Send + 'static>(
    job: impl FnOnce() -> Result<T, String> + Send + 'static,
) -> Result<T, String> {
    tauri::async_runtime::spawn_blocking(job)
        .await
        .map_err(|e| format!("No se pudo ejecutar systemctl: {e}"))?
}

#[tauri::command]
pub async fn assistant_unit_state() -> Result<AssistantUnitState, String> {
    blocking(read_unit_state).await
}

#[tauri::command]
pub async fn set_assistant_service_enabled(enabled: bool) -> Result<AssistantUnitState, String> {
    blocking(move || apply_service_steps(enabled)).await
}

// Sólo se reinicia el demonio: el puente de red (`vasak-assistant-broker.service`)
// lo arrastra `PartOf=vasak-assistant.service` del lado del servicio. No agregarlo
// acá: se reiniciaría dos veces.
#[tauri::command]
pub async fn restart_assistant_service() -> Result<(), String> {
    blocking(|| systemctl(&["try-restart", UNIT])).await
}

// ── Pegamento: D-Bus ──────────────────────────────────────────────────────────

fn error_parts(error: &zbus5::Error) -> Option<(&str, Option<&str>)> {
    match error {
        zbus5::Error::MethodError(name, description, _) => {
            Some((name.as_str(), description.as_deref()))
        }
        _ => None,
    }
}

fn describe(error: &zbus5::Error) -> String {
    match error_parts(error) {
        Some((name, description)) => describe_service_error(name, description),
        None => format!("No se pudo hablar con el asistente: {error}"),
    }
}

/// Deja en el registro el resultado de una llamada.
fn log_result<R>(label: &str, result: &zbus5::Result<R>) {
    match result {
        Ok(_) => log_debug(&call_ok_line(label)),
        Err(error) => log_failure(label, error),
    }
}

fn log_failure(label: &str, error: &zbus5::Error) {
    // Un desajuste de aridad con un daemon viejo se recupera reintentando con la
    // forma vieja: es un aviso, no un error (como el método desconocido de abajo).
    if is_signature_mismatch(error) {
        log_warning(&old_signature_line(label));
        return;
    }
    match error_parts(error) {
        Some((name, _)) if is_notice_error(name) => log_warning(&dbus_notice_line(label, name)),
        parts => log_error(&dbus_error_line(label, parts.map(|(name, _)| name))),
    }
}

/// `describe`, dejando antes el error en el registro.
fn logged(label: &str, error: zbus5::Error) -> String {
    log_failure(label, &error);
    describe(&error)
}

fn is_unknown_method(error: &zbus5::Error) -> bool {
    error_parts(error).is_some_and(|(name, _)| name == UNKNOWN_METHOD)
}

/// Si el error es un desajuste de firma entre esta app y un servicio viejo, por
/// haber cambiado la aridad de un método (`SetProvider`/`GetProvider` pasaron de
/// 4 a 5 campos con `auth_method`). Cubre las dos puntas:
///
/// * **al enviar** (`SetProvider`): el dispatch del daemon viejo rechaza el cuerpo
///   de más campos antes de correr el método, con un `MethodError` de nombre
///   [`ZBUS_DISPATCH_ERROR`];
/// * **al recibir** (`GetProvider`): la respuesta de menos campos del daemon viejo
///   no entra en la tupla nueva al deserializarla acá, y zbus da un
///   `SignatureMismatch` local (no un `MethodError`).
///
/// En ambos casos el método existe: sólo cambió su aridad, así que al toparlo se
/// reintenta con la forma vieja. Es preciso a propósito: no traga los errores
/// propios del daemon (que llevan el prefijo `ar.net.vasak.os.Assistant.Error.`)
/// ni el método desconocido.
fn is_signature_mismatch(error: &zbus5::Error) -> bool {
    match error {
        zbus5::Error::MethodError(name, _, _) => name.as_str() == ZBUS_DISPATCH_ERROR,
        zbus5::Error::Variant(zbus5::zvariant::Error::SignatureMismatch(_, _)) => true,
        _ => false,
    }
}

async fn session() -> Result<Connection, String> {
    Connection::session().await.map_err(|e| {
        log_error(&dbus_error_line("abrir el bus de sesión", None));
        format!("No se pudo abrir el bus de sesión: {e}")
    })
}

async fn bus_call<B, R>(conn: &Connection, method: &str, body: &B) -> zbus5::Result<R>
where
    B: Serialize + zbus5::zvariant::DynamicType,
    R: serde::de::DeserializeOwned + Type,
{
    conn.call_method(
        Some("org.freedesktop.DBus"),
        "/org/freedesktop/DBus",
        Some("org.freedesktop.DBus"),
        method,
        body,
    )
    .await?
    .body()
    .deserialize()
}

/// Las credenciales del dueño de un nombre (`GetConnectionCredentials`). Las
/// claves que no se nombran acá se ignoran. `ProcessFD` lo entrega dbus-broker;
/// con un `dbus-daemon` viejo puede faltar y entonces se cae al `pid` solo.
#[derive(DeserializeDict, Type)]
#[zvariant(signature = "a{sv}")]
struct OwnerCredentials {
    #[zvariant(rename = "ProcessID")]
    process_id: Option<u32>,
    #[zvariant(rename = "ProcessFD")]
    process_fd: Option<OwnedFd>,
}

/// `true` si el pidfd todavía apunta a un proceso sin cosechar: su `pid` no se
/// pudo reciclar entre que el bus lo anotó y ahora, así que lo que se leyó de
/// `/proc/<pid>` es de ese proceso y no de otro que heredó el `pid`. Se
/// comprueba **después** de esas lecturas. `pidfd_send_signal` con la señal 0
/// devuelve `ESRCH` recién cuando el proceso fue cosechado.
fn pidfd_still_alive(fd: BorrowedFd<'_>) -> bool {
    // SAFETY: syscall sin punteros de salida; `fd` sigue prestado durante la llamada.
    let rc = unsafe {
        libc::syscall(
            libc::SYS_pidfd_send_signal,
            fd.as_raw_fd(),
            0,
            std::ptr::null::<libc::siginfo_t>(),
            0u32,
        )
    };
    rc == 0
}

/// El nombre único del dueño de `ar.net.vasak.os.Assistant`, sólo si es el
/// proceso principal de `vasak-assistant.service` (ver `owner_is_assistant`).
/// Si nadie lo tiene, lo arranca por activación (que pasa por la misma unidad
/// de systemd); el `MainPID` se lee después, así que el recién arrancado
/// también tiene que coincidir.
async fn verify_owner(conn: &Connection) -> Result<String, String> {
    let owner: String = match bus_call(conn, "GetNameOwner", &(SERVICE,)).await {
        Ok(owner) => owner,
        Err(e) if error_parts(&e).is_some_and(|(name, _)| name == NAME_HAS_NO_OWNER) => {
            let _: u32 = bus_call(conn, "StartServiceByName", &(SERVICE, 0u32))
                .await
                .map_err(|e| logged("StartServiceByName", e))?;
            bus_call(conn, "GetNameOwner", &(SERVICE,))
                .await
                .map_err(|e| logged("GetNameOwner", e))?
        }
        Err(e) => return Err(logged("GetNameOwner", e)),
    };
    let creds: OwnerCredentials = bus_call(conn, "GetConnectionCredentials", &(owner.as_str(),))
        .await
        .map_err(|e| logged("GetConnectionCredentials", e))?;
    let Some(pid) = creds.process_id else {
        log_error(&dbus_error_line(
            "GetConnectionCredentials",
            Some("sin ProcessID"),
        ));
        return Err(format!("El bus no informó el pid del dueño de {SERVICE}."));
    };
    let main_pid = blocking(read_main_pid).await?;
    // Cualquier lectura que falle cuenta como «no es el asistente».
    let exe = tokio::fs::read_link(format!("/proc/{pid}/exe"))
        .await
        .unwrap_or_default();
    let cgroup = tokio::fs::read_to_string(format!("/proc/{pid}/cgroup"))
        .await
        .unwrap_or_default();
    let uid = tokio::fs::metadata("/proc/self").await.map(|m| m.uid());
    // El pidfd del bus (si lo dio) cierra la carrera del pid reciclado; sin él,
    // el comportamiento es el de antes.
    let owner_alive = creds
        .process_fd
        .as_ref()
        .is_none_or(|fd| pidfd_still_alive(fd.as_fd()));
    let rejection = match uid {
        Ok(uid) => owner_rejection(pid, main_pid, &exe, &cgroup, uid, owner_alive),
        Err(_) => Some("no se pudo leer el uid propio"),
    };
    if let Some(reason) = rejection {
        log_error(&owner_rejected_line(pid, reason));
        return Err(format!(
            "El servicio que responde como asistente no es {UNIT}: no se le habla."
        ));
    }
    Ok(owner)
}

/// Comprueba el dueño y llama al método en su nombre único.
/// `url` es la dirección que lleva la llamada, si lleva: al registro va sólo su
/// origen.
async fn assistant_call<B, R>(
    method: &str,
    url: Option<&str>,
    body: &B,
) -> Result<zbus5::Result<R>, String>
where
    B: Serialize + zbus5::zvariant::DynamicType,
    R: serde::de::DeserializeOwned + Type,
{
    let conn = session().await?;
    let owner = verify_owner(&conn).await?;
    let reply = conn
        .call_method(Some(owner.as_str()), PATH, Some(SERVICE), method, body)
        .await
        .and_then(|message| message.body().deserialize());
    log_result(&call_label(method, url), &reply);
    Ok(reply)
}

#[tauri::command]
pub async fn assistant_status() -> Result<AssistantStatus, String> {
    let status: ServiceStatus = assistant_call("Status", None, &())
        .await?
        .map_err(|e| describe(&e))?;
    Ok(status_view_from_contract(status))
}

#[tauri::command]
pub async fn assistant_capabilities() -> Result<Vec<AssistantCapability>, String> {
    let capabilities: Vec<Capability> = assistant_call("Capabilities", None, &())
        .await?
        .map_err(|e| describe(&e))?;
    Ok(capabilities
        .into_iter()
        .map(capability_view_from_contract)
        .collect())
}

#[tauri::command]
pub async fn assistant_models() -> Result<Vec<String>, String> {
    assistant_call("Models", None, &())
        .await?
        .map_err(|e| describe(&e))
}

/// `None` si el servicio instalado todavía no tiene `HasProviderKey`.
#[tauri::command]
pub async fn assistant_has_provider_key(url: String) -> Result<Option<bool>, String> {
    let url = validate_provider_url(&url)?;
    match assistant_call::<_, bool>("HasProviderKey", Some(url), &(url,)).await? {
        Ok(has) => Ok(Some(has)),
        Err(e) if is_unknown_method(&e) => Ok(None),
        Err(e) => Err(describe(&e)),
    }
}

/// Si hay una sesión de login web (OAuth de Claude) activa. Espejo de
/// `assistant_has_provider_key`, pero sin dirección: la sesión no es por
/// proveedor. `None` si el servicio instalado todavía no tiene
/// `HasProviderSession`.
#[tauri::command]
pub async fn assistant_has_provider_session() -> Result<Option<bool>, String> {
    match assistant_call::<_, bool>("HasProviderSession", None, &()).await? {
        Ok(has) => Ok(Some(has)),
        Err(e) if is_unknown_method(&e) => Ok(None),
        Err(e) => Err(describe(&e)),
    }
}

/// Guarda la clave en el llavero, a través del servicio. La clave no va a
/// ningún log ni mensaje: del error del servicio sólo se usa el nombre.
#[tauri::command]
pub async fn set_assistant_provider_key(url: String, key: String) -> Result<(), String> {
    let url = validate_provider_url(&url)?;
    let key = validate_provider_key(&key)?;
    match assistant_call::<_, ()>("SetProviderKey", Some(url), &(url, key)).await? {
        Ok(()) => Ok(()),
        Err(e) if is_unknown_method(&e) => Err(
            "El servicio instalado no permite guardar la clave: actualizá vasak-assistant.".into(),
        ),
        Err(e) => Err(match error_parts(&e) {
            Some((name, _)) => describe_set_key_error(name),
            None => "No se pudo hablar con el asistente para guardar la clave.".into(),
        }),
    }
}

const PROVIDER_UNSUPPORTED: &str =
    "El servicio instalado no permite elegir el proveedor: actualizá vasak-assistant.";

/// El error de `SetProvider` en palabras para la ventana, sea cual sea la aridad
/// de la llamada que falló.
fn set_provider_error_message(error: &zbus5::Error) -> String {
    match error_parts(error) {
        Some((name, _)) => describe_set_provider_error(name),
        None => "No se pudo hablar con el asistente para guardar el proveedor.".into(),
    }
}

/// Guarda el proveedor en el servicio (`provider.json`). Cadena vacía: el campo
/// se omite. El servicio valida; acá sólo se descarta lo que no podría ser una
/// dirección.
///
/// `auth_method` (`api_key` u `oauth`) se envía como 5º campo. Un daemon viejo
/// expone `SetProvider` con 4 campos y rechaza el cuerpo de 5 por firma
/// ([`is_signature_mismatch`]): ahí se **reintenta con 4 campos** (el
/// comportamiento viejo, sin `auth_method`). No se pierde nada: ese daemon maneja
/// el `auth_method` por su cuenta —conserva el login web si ya estaba y vuelve a
/// `api_key` al cambiar de backend—, así que degradar a 4 campos deja al servicio
/// decidir, en vez de romper (decisión 2: no disponible, nunca roto).
#[tauri::command]
pub async fn set_assistant_provider(
    backend: String,
    url: String,
    model: String,
    allow_remote: bool,
    auth_method: String,
) -> Result<(), String> {
    let (backend, model) = validate_provider_fields(&backend, &model)?;
    let auth_method = validate_auth_method(&auth_method)?;
    let url = url.trim();
    let url = if url.is_empty() {
        url
    } else {
        validate_provider_url(url)?
    };
    let label_url = (!url.is_empty()).then_some(url);

    // Primero con la firma nueva de 5 campos.
    let body = (backend, url, model, allow_remote, auth_method);
    match assistant_call::<_, ()>("SetProvider", label_url, &body).await? {
        Ok(()) => return Ok(()),
        Err(e) if is_unknown_method(&e) => return Err(PROVIDER_UNSUPPORTED.into()),
        // Daemon viejo: `SetProvider` existe, pero con 4 campos. Se reintenta sin
        // `auth_method`; cae al camino de abajo.
        Err(e) if is_signature_mismatch(&e) => {}
        Err(e) => return Err(set_provider_error_message(&e)),
    }

    // Reintento con la firma vieja de 4 campos.
    let body = (backend, url, model, allow_remote);
    match assistant_call::<_, ()>("SetProvider", label_url, &body).await? {
        Ok(()) => Ok(()),
        Err(e) if is_unknown_method(&e) => Err(PROVIDER_UNSUPPORTED.into()),
        Err(e) => Err(set_provider_error_message(&e)),
    }
}

/// El proveedor guardado, tal cual está en `provider.json` (cadenas vacías si
/// faltan). `None` si el servicio instalado todavía no tiene `GetProvider`.
///
/// Se lee primero la 5-tupla nueva (con `auth_method`). Un daemon viejo responde
/// la 4-tupla vieja, que no entra en la nueva al deserializar y da un desajuste de
/// firma ([`is_signature_mismatch`]): ahí se **reintenta leyendo 4 campos** y
/// `auth_method` queda vacío (ese daemon no lo informa).
#[tauri::command]
pub async fn get_assistant_provider() -> Result<Option<AssistantProvider>, String> {
    // Primero la 5-tupla nueva.
    match assistant_call::<_, (String, String, String, bool, String)>("GetProvider", None, &())
        .await?
    {
        Ok((backend, url, model, allow_remote, auth_method)) => {
            return Ok(Some(AssistantProvider {
                backend,
                url,
                model,
                allow_remote,
                auth_method,
            }))
        }
        Err(e) if is_unknown_method(&e) => return Ok(None),
        // Daemon viejo: responde 4 campos. Cae al reintento de abajo.
        Err(e) if is_signature_mismatch(&e) => {}
        Err(e) => return Err(describe(&e)),
    }

    // Reintento leyendo la 4-tupla vieja; `auth_method` vuelve vacío.
    match assistant_call::<_, (String, String, String, bool)>("GetProvider", None, &()).await? {
        Ok((backend, url, model, allow_remote)) => Ok(Some(AssistantProvider {
            backend,
            url,
            model,
            allow_remote,
            auth_method: String::new(),
        })),
        Err(e) if is_unknown_method(&e) => Ok(None),
        Err(e) => Err(describe(&e)),
    }
}

/// El cuerpo de `SetScope` y la respuesta de `GetScope`, en el orden del contrato
/// D-Bus del demonio (firma `bbbbbbbbbasasas`): nueve booleanos y tres listas.
type ScopeTuple = (
    bool,
    bool,
    bool,
    bool,
    bool,
    bool,
    bool,
    bool,
    bool,
    Vec<String>,
    Vec<String>,
    Vec<String>,
);

/// La respuesta de `GetScope` de un demonio viejo, anterior a `share_diagnostics`
/// (firma `bbbbbbbbasasas`): ocho booleanos y tres listas, sin el noveno booleano.
type OldScopeTuple = (
    bool,
    bool,
    bool,
    bool,
    bool,
    bool,
    bool,
    bool,
    Vec<String>,
    Vec<String>,
    Vec<String>,
);

/// Un [`AssistantScope`] como la tupla de `SetScope`, en el orden del contrato.
/// Pura y testeable (a diferencia de [`set_assistant_scope`], que necesita el bus):
/// ancla el orden exacto en que cada campo entra en la tupla.
fn scope_body(scope: AssistantScope) -> ScopeTuple {
    (
        scope.share_memory,
        scope.share_mail,
        scope.share_calendar,
        scope.share_contacts,
        scope.share_files,
        scope.share_logs,
        scope.logs_allow_system,
        scope.share_status,
        scope.share_diagnostics,
        scope.files_roots,
        scope.web_allowed_hosts,
        scope.logs_allowed_units,
    )
}

/// La respuesta de `GetScope` como [`AssistantScope`], en el orden del contrato.
/// Espejo puro de [`scope_body`]: ancla a qué campo va cada posición de la tupla.
fn scope_from_reply(reply: ScopeTuple) -> AssistantScope {
    let (
        share_memory,
        share_mail,
        share_calendar,
        share_contacts,
        share_files,
        share_logs,
        logs_allow_system,
        share_status,
        share_diagnostics,
        files_roots,
        web_allowed_hosts,
        logs_allowed_units,
    ) = reply;
    AssistantScope {
        share_memory,
        share_mail,
        share_calendar,
        share_contacts,
        share_files,
        share_logs,
        logs_allow_system,
        share_status,
        share_diagnostics,
        files_roots,
        web_allowed_hosts,
        logs_allowed_units,
    }
}

/// La respuesta de `GetScope` de un demonio viejo (8 booleanos) como
/// [`AssistantScope`]. Inserta `share_diagnostics = false` —ese demonio no lo
/// informa— y delega en [`scope_from_reply`] para no duplicar el mapeo de campos
/// ni el orden de las listas.
fn scope_from_old_reply(reply: OldScopeTuple) -> AssistantScope {
    let (
        share_memory,
        share_mail,
        share_calendar,
        share_contacts,
        share_files,
        share_logs,
        logs_allow_system,
        share_status,
        files_roots,
        web_allowed_hosts,
        logs_allowed_units,
    ) = reply;
    scope_from_reply((
        share_memory,
        share_mail,
        share_calendar,
        share_contacts,
        share_files,
        share_logs,
        logs_allow_system,
        share_status,
        false,
        files_roots,
        web_allowed_hosts,
        logs_allowed_units,
    ))
}

/// Guarda el alcance fino por D-Bus (`SetScope`, firma `bbbbbbbbbasasas`). Devuelve
/// `true` si el demonio lo guardó y `false` si es viejo y no tiene el método
/// (`UnknownMethod`): ahí la ventana cae a escribir `vasak.conf`, como antes. El
/// método es nuevo, así que se detecta por [`is_unknown_method`] y no por
/// [`is_signature_mismatch`]. Un `AccessDenied` u otro error del demonio no se
/// traga: se devuelve como error.
///
/// A diferencia de la lectura ([`get_assistant_scope`]), aquí no hay reintento con
/// la firma vieja de 8 campos: contra un demonio anterior a `share_diagnostics`,
/// guardar con la firma nueva falla y así queda (sólo la lectura se vuelve
/// resiliente a una instalación mixta).
#[tauri::command]
pub async fn set_assistant_scope(scope: AssistantScope) -> Result<bool, String> {
    let body = scope_body(scope);
    match assistant_call::<_, ()>("SetScope", None, &body).await? {
        Ok(()) => Ok(true),
        Err(e) if is_unknown_method(&e) => Ok(false),
        Err(e) => Err(match error_parts(&e) {
            Some((name, _)) => describe_set_scope_error(name),
            None => "No se pudo hablar con el asistente para guardar el alcance.".into(),
        }),
    }
}

/// El alcance guardado en el demonio. `None` si el servicio instalado todavía no
/// tiene `GetScope` (la ventana lee entonces `vasak.conf`).
///
/// Se lee primero la tupla nueva de 9 booleanos. Un demonio viejo (una instalación
/// mixta: settings nuevo, asistente anterior a `share_diagnostics`) responde 8
/// booleanos, que no entran en la tupla nueva al deserializar y dan un desajuste de
/// firma ([`is_signature_mismatch`]): ahí se **reintenta leyendo 8 campos** y
/// `share_diagnostics` queda apagado. Sin el reintento, el error vacía el alcance en
/// la ventana y apaga todos los toggles de «Compartir».
#[tauri::command]
pub async fn get_assistant_scope() -> Result<Option<AssistantScope>, String> {
    // Primero la tupla nueva de 9 booleanos.
    match assistant_call::<_, ScopeTuple>("GetScope", None, &()).await? {
        Ok(reply) => return Ok(Some(scope_from_reply(reply))),
        Err(e) if is_unknown_method(&e) => return Ok(None),
        // Demonio viejo: responde 8 booleanos. Cae al reintento de abajo.
        Err(e) if is_signature_mismatch(&e) => {}
        Err(e) => return Err(describe(&e)),
    }

    // Reintento leyendo la 8-tupla vieja; `share_diagnostics` vuelve apagado.
    match assistant_call::<_, OldScopeTuple>("GetScope", None, &()).await? {
        Ok(reply) => Ok(Some(scope_from_old_reply(reply))),
        Err(e) if is_unknown_method(&e) => Ok(None),
        Err(e) => Err(describe(&e)),
    }
}

/// `None` si el servicio instalado todavía no tiene memoria (`MemoryStatus`).
#[tauri::command]
pub async fn assistant_memory_status() -> Result<Option<AssistantMemoryStatus>, String> {
    match assistant_call::<_, MemoryStatus>("MemoryStatus", None, &()).await? {
        Ok(status) => Ok(Some(memory_view_from_contract(status))),
        Err(e) if is_unknown_method(&e) => Ok(None),
        Err(e) => Err(describe(&e)),
    }
}

const MEMORY_UNSUPPORTED: &str =
    "El servicio instalado no tiene memoria: actualizá vasak-assistant.";

/// Apagar no borra: los archivos y la llave quedan.
#[tauri::command]
pub async fn set_assistant_memory_enabled(enabled: bool) -> Result<(), String> {
    match assistant_call::<_, ()>("SetMemoryEnabled", None, &(enabled,)).await? {
        Ok(()) => Ok(()),
        Err(e) if is_unknown_method(&e) => Err(MEMORY_UNSUPPORTED.into()),
        Err(e) => Err(describe(&e)),
    }
}

/// Borra la memoria; si estaba encendida, el servicio la recrea vacía.
#[tauri::command]
pub async fn clear_assistant_memory() -> Result<(), String> {
    match assistant_call::<_, ()>("ClearMemory", None, &()).await? {
        Ok(()) => Ok(()),
        Err(e) if is_unknown_method(&e) => Err(MEMORY_UNSUPPORTED.into()),
        Err(e) => Err(describe(&e)),
    }
}

// ── Login web (OAuth de Claude) ─────────────────────────────────────────────────

/// La ruta absoluta del binario `ant`, donde lo instala el paquete
/// `anthropic-cli-bin`. Absoluta a propósito: no se resuelve por PATH, que una app
/// confinada podría torcer plantando un `ant` propio antes en el PATH de la sesión
/// (el mismo criterio que el broker en `vasak-assistant`).
const ANT_BIN: &str = "/usr/bin/ant";

/// Sólo en pruebas: pisa el binario `ant` para inyectar uno de mentira. En
/// release ni se lee, así que la ruta absoluta es la única posible.
#[cfg(test)]
const ANT_BIN_ENV: &str = "VASAK_ANT_BIN";

/// Cuánto se espera a que termine el login web antes de abandonarlo. El flujo es
/// interactivo (la persona abre el navegador y completa el login), así que el
/// plazo es largo; al vencer se mata el proceso.
const LOGIN_TIMEOUT: Duration = Duration::from_secs(300);

/// El `PATH` acotado con el que corre `ant`: sólo las rutas del sistema. No se
/// hereda el de la sesión (podría venir envenenado por `~/.config/environment.d`);
/// a `ant` le alcanza con esto para los pocos binarios que invoca. Igual que el
/// `SAFE_PATH` del broker en `vasak-assistant`.
const SAFE_PATH: &str = "/usr/bin:/bin";

/// El subdirectorio de config de `ant` bajo el home, donde guarda y rota el perfil
/// OAuth. Se le pasa explícito en `ANTHROPIC_CONFIG_DIR`, el mismo valor canónico
/// que usa el broker: así el token del login queda donde el broker lo lee.
const ANT_CONFIG_SUBDIR: &str = ".config/anthropic";

/// Las únicas variables del entorno de sesión que se copian a `ant`: lo mínimo
/// para que abra el navegador. No llevan credenciales. Todo lo demás —incluidas
/// `ANTHROPIC_*`, `BROWSER`, `LD_PRELOAD` y `LD_LIBRARY_PATH`— se deja afuera a
/// propósito (ver `assistant_provider_login`).
const LOGIN_GRAPHICAL_ENV: [&str; 8] = [
    "DISPLAY",
    "WAYLAND_DISPLAY",
    "XDG_RUNTIME_DIR",
    "XDG_CURRENT_DESKTOP",
    "XDG_SESSION_TYPE",
    "DBUS_SESSION_BUS_ADDRESS",
    "XAUTHORITY",
    "LANG",
];

/// Un login web a la vez. El panel ya lo evita, pero la guarda propia cierra la
/// carrera si llegan dos invocaciones: la segunda se rechaza en vez de arrancar
/// otro `ant` en paralelo.
static LOGIN_IN_PROGRESS: AtomicBool = AtomicBool::new(false);

/// Toma la bandera de «login en curso» y la suelta al salir, por cualquier
/// camino (éxito, error, plazo vencido o cancelación del future).
struct LoginGuard;

impl LoginGuard {
    /// `Some` si no había otro login en curso; `None` si ya lo había.
    fn acquire() -> Option<Self> {
        if LOGIN_IN_PROGRESS.swap(true, Ordering::SeqCst) {
            None
        } else {
            Some(Self)
        }
    }
}

impl Drop for LoginGuard {
    fn drop(&mut self) {
        LOGIN_IN_PROGRESS.store(false, Ordering::SeqCst);
    }
}

/// El binario `ant` a correr: la ruta absoluta de producción. Sólo en pruebas
/// `VASAK_ANT_BIN` la pisa para inyectar un `ant` de mentira.
fn ant_bin() -> std::ffi::OsString {
    #[cfg(test)]
    if let Some(bin) = std::env::var_os(ANT_BIN_ENV).filter(|value| !value.is_empty()) {
        return bin;
    }
    ANT_BIN.into()
}

/// Lanza el login web de Claude: corre `ant auth login`, que abre el navegador
/// solo y levanta un callback local donde la persona completa la sesión. Desde el
/// panel no tocamos credenciales: sólo disparamos el flujo de `ant`.
///
/// **Entorno.** Igual que el broker, se corre con el entorno **vaciado**
/// (`env_clear`) y se reconstruye sólo lo necesario con una lista blanca. Heredar
/// el entorno entero reabriría el mismo ataque que el broker cierra: una app puede
/// plantar `~/.config/environment.d/*.conf` (fuera del AppArmor), el gestor de
/// usuario lo inyecta en la sesión, y de ahí `ANTHROPIC_BASE_URL`/
/// `ANTHROPIC_CONFIG_DIR` robarían el token, o `BROWSER`/`PATH`/`LD_PRELOAD`
/// lograrían ejecución de código. Entonces se arma: `PATH` acotado; `HOME` y
/// `ANTHROPIC_CONFIG_DIR` explícitos (el valor canónico del broker, para que el
/// token quede donde el broker lo lee); y **sólo** las variables gráficas
/// ([`LOGIN_GRAPHICAL_ENV`]) que `ant` necesita para abrir el navegador —no llevan
/// credenciales—. Nunca se reinyectan `ANTHROPIC_*`, `BROWSER`, `LD_PRELOAD` ni
/// `LD_LIBRARY_PATH`. La diferencia con el broker (que no copia ninguna gráfica) es
/// que acá el login es una acción iniciada por la persona y tiene que abrir el
/// navegador; la postura de allowlist es la misma.
///
/// `stdin`/`stdout`/`stderr` nulos: el login es por navegador, su salida no hace
/// falta en el journal de la app y podría traer la URL o estado. `kill_on_drop`,
/// para que al vencer el plazo no quede `ant` vivo. El mensaje de error nunca lleva
/// el stdout/stderr de `ant`.
#[tauri::command]
pub async fn assistant_provider_login() -> Result<(), String> {
    let Some(_guard) = LoginGuard::acquire() else {
        return Err("Ya hay un login web en curso. Esperá a que termine.".into());
    };

    let mut command = tokio::process::Command::new(ant_bin());
    command
        .args(["auth", "login"])
        // Entorno vaciado y reconstruido con allowlist (ver arriba).
        .env_clear()
        .env("PATH", SAFE_PATH)
        .stdin(Stdio::null())
        .stdout(Stdio::null())
        .stderr(Stdio::null())
        .kill_on_drop(true);
    // HOME y el dir de config explícito, para que `ant` encuentre y rote su perfil
    // OAuth en la carpeta canónica (la misma que lee el broker). Sin HOME se corre
    // igual: peor caso, `ant` usa su default y no hay sesión.
    if let Some(home) = std::env::var_os("HOME").filter(|value| !value.is_empty()) {
        command.env(
            "ANTHROPIC_CONFIG_DIR",
            Path::new(&home).join(ANT_CONFIG_SUBDIR),
        );
        command.env("HOME", home);
    }
    // Sólo las gráficas, copiadas del entorno actual, para abrir el navegador.
    for var in LOGIN_GRAPHICAL_ENV {
        if let Some(value) = std::env::var_os(var).filter(|value| !value.is_empty()) {
            command.env(var, value);
        }
    }
    match tokio::time::timeout(LOGIN_TIMEOUT, command.status()).await {
        Ok(Ok(status)) if status.success() => {
            log_debug(&call_ok_line("ant auth login"));
            Ok(())
        }
        Ok(Ok(status)) => {
            log_error(&login_exit_line(status.code()));
            Err("El login web no se completó.".into())
        }
        Ok(Err(e)) if e.kind() == std::io::ErrorKind::NotFound => {
            log_warning(&login_missing_line());
            Err("El login web no está disponible: falta la CLI de Claude (ant).".into())
        }
        Ok(Err(e)) => {
            log_error(&login_spawn_error_line(e.kind()));
            Err("No se pudo iniciar el login web.".into())
        }
        Err(_) => {
            log_warning(&login_timeout_line());
            Err("El login web tardó demasiado y se canceló.".into())
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn modelo() -> AssistantModel {
        AssistantModel {
            provider: "openai".into(),
            name: "gpt-x".into(),
            local: false,
            host: "api.ejemplo.com".into(),
        }
    }

    // ── Vista desde el contrato ───────────────────────────────────────────────

    fn modelo_del_contrato() -> ModelInfo {
        ModelInfo {
            provider: "ollama".into(),
            name: "llama3.2:latest".into(),
            local: true,
            host: "127.0.0.1".into(),
        }
    }

    #[test]
    fn el_modelo_del_contrato_se_copia_entero_a_la_vista() {
        let vista = model_view_from_contract(modelo_del_contrato());
        assert_eq!(vista.provider, "ollama");
        assert_eq!(vista.name, "llama3.2:latest");
        assert!(vista.local);
        assert_eq!(vista.host, "127.0.0.1");
        let remoto = model_view_from_contract(ModelInfo {
            local: false,
            host: "api.openai.com".into(),
            ..modelo_del_contrato()
        });
        assert!(!remoto.local);
        assert_eq!(remoto.host, "api.openai.com");
    }

    #[test]
    fn el_estado_del_contrato_se_copia_entero_a_la_vista() {
        let vista = status_view_from_contract(ServiceStatus {
            backend_available: true,
            reason: "sin motivo".into(),
            model: modelo_del_contrato(),
            conversations: 7,
        });
        assert!(vista.backend_available);
        assert_eq!(vista.reason, "sin motivo");
        assert_eq!(vista.model, model_view_from_contract(modelo_del_contrato()));
        assert_eq!(vista.conversations, 7);
        let json = serde_json::to_value(&vista).unwrap();
        assert_eq!(json["backendAvailable"], true);
        assert_eq!(json["conversations"], 7);
        assert_eq!(json["model"]["host"], "127.0.0.1");
        assert!(json.get("backend_available").is_none());
    }

    #[test]
    fn la_capacidad_del_contrato_se_copia_entera_a_la_vista() {
        let vista = capability_view_from_contract(Capability {
            domain: "mail".into(),
            available: false,
            reason: "falta el permiso".into(),
        });
        assert_eq!(vista.domain, "mail");
        assert!(!vista.available);
        assert_eq!(vista.reason, "falta el permiso");
        let json = serde_json::to_value(&vista).unwrap();
        assert_eq!(
            json,
            serde_json::json!({"domain": "mail", "available": false, "reason": "falta el permiso"})
        );
    }

    #[test]
    fn la_memoria_del_contrato_se_copia_entera_a_la_vista() {
        let vista = memory_view_from_contract(MemoryStatus {
            enabled: true,
            available: false,
            reason: "El llavero está bloqueado".into(),
            bytes: 4_294_967_296,
        });
        assert!(vista.enabled);
        assert!(!vista.available);
        assert_eq!(vista.reason, "El llavero está bloqueado");
        assert_eq!(vista.bytes, 4_294_967_296);
        let json = serde_json::to_value(&vista).unwrap();
        assert_eq!(json["bytes"], 4_294_967_296u64);
    }

    // Si un bump de `vasak-assistant-protocol` cambia la forma en el cable, esto
    // rompe acá en vez de desincronizarse en silencio con el demonio.
    #[test]
    fn las_firmas_del_cable_son_las_que_espera_el_demonio() {
        assert_eq!(ModelInfo::SIGNATURE.to_string(), "(ssbs)");
        assert_eq!(ServiceStatus::SIGNATURE.to_string(), "(bs(ssbs)u)");
        assert_eq!(Capability::SIGNATURE.to_string(), "(sbs)");
        assert_eq!(MemoryStatus::SIGNATURE.to_string(), "(bbst)");
    }

    // ── Vista hacia la ventana ────────────────────────────────────────────────
    //
    // El contrato del cable (firmas, ida y vuelta por D-Bus) lo prueba el crate
    // `vasak-assistant-protocol`; acá sólo se comprueba la vista en camelCase.

    #[test]
    fn hacia_la_ventana_los_campos_van_en_camel_case() {
        let status = AssistantStatus {
            backend_available: true,
            reason: String::new(),
            model: modelo(),
            conversations: 2,
        };
        let json = serde_json::to_value(&status).unwrap();
        assert_eq!(json["backendAvailable"], true);
        assert_eq!(json["conversations"], 2);
        assert_eq!(json["model"]["local"], false);
        assert_eq!(json["model"]["host"], "api.ejemplo.com");
        assert!(json.get("backend_available").is_none());

        let unit = serde_json::to_value(AssistantUnitState {
            installed: true,
            enabled: true,
            active: false,
            masked: false,
        })
        .unwrap();
        assert_eq!(
            unit,
            serde_json::json!({"installed": true, "enabled": true, "active": false, "masked": false})
        );
    }

    // ── parse_unit_state ──────────────────────────────────────────────────────

    #[test]
    fn una_unidad_habilitada_y_activa_se_lee_completa() {
        let s = parse_unit_state("LoadState=loaded\nActiveState=active\nUnitFileState=enabled\n");
        assert_eq!(
            s,
            AssistantUnitState {
                installed: true,
                enabled: true,
                active: true,
                masked: false
            }
        );
    }

    #[test]
    fn una_unidad_inexistente_no_esta_instalada() {
        let s = parse_unit_state("LoadState=not-found\nActiveState=inactive\nUnitFileState=\n");
        assert_eq!(s, AssistantUnitState::default());
        assert_eq!(parse_unit_state(""), AssistantUnitState::default());
    }

    #[test]
    fn una_unidad_enmascarada_no_cuenta_como_habilitada() {
        let por_carga =
            parse_unit_state("LoadState=masked\nActiveState=inactive\nUnitFileState=masked");
        assert!(por_carga.masked && por_carga.installed && !por_carga.enabled);
        // `enabled-runtime` empieza con «enabled», pero enmascarada manda.
        let por_archivo =
            parse_unit_state("LoadState=loaded\nActiveState=inactive\nUnitFileState=masked");
        assert!(por_archivo.masked && !por_archivo.enabled);
        let ambas = parse_unit_state("LoadState=masked\nUnitFileState=enabled");
        assert!(ambas.masked && !ambas.enabled);
    }

    #[test]
    fn enabled_runtime_cuenta_como_habilitada() {
        let s = parse_unit_state(
            "LoadState=loaded\nActiveState=inactive\nUnitFileState=enabled-runtime",
        );
        assert!(s.enabled && !s.active);
        let d = parse_unit_state("LoadState=loaded\nActiveState=inactive\nUnitFileState=disabled");
        assert!(!d.enabled && d.installed);
    }

    #[test]
    fn solo_activa_recargando_o_activandose_cuentan_como_activa() {
        for (estado, activa) in [
            ("active", true),
            ("reloading", true),
            ("activating", true),
            ("inactive", false),
            ("failed", false),
            ("deactivating", false),
        ] {
            let s = parse_unit_state(&format!("LoadState=loaded\nActiveState={estado}"));
            assert_eq!(s.active, activa, "ActiveState={estado}");
        }
    }

    #[test]
    fn las_lineas_ajenas_o_con_espacios_no_confunden_la_lectura() {
        let s = parse_unit_state("  LoadState=loaded  \nruido\nOtra=cosa\n ActiveState=active\n");
        assert!(s.installed && s.active);
    }

    // ── service_steps ─────────────────────────────────────────────────────────

    #[test]
    fn encender_desenmascara_y_habilita_con_now() {
        assert_eq!(
            service_steps(true),
            vec![
                vec!["unmask", "vasak-assistant.service"],
                vec!["enable", "--now", "vasak-assistant.service"]
            ]
        );
    }

    #[test]
    fn apagar_deshabilita_con_now_y_termina_enmascarando() {
        let pasos = service_steps(false);
        assert_eq!(
            pasos,
            vec![
                vec!["disable", "--now", "vasak-assistant.service"],
                vec!["mask", "vasak-assistant.service"]
            ]
        );
        // Sin `mask` la activación por D-Bus lo resucita.
        assert_eq!(pasos.last().unwrap()[0], "mask");
    }

    // ── cgroup_is_assistant_unit ──────────────────────────────────────────────

    #[test]
    fn el_cgroup_de_la_unidad_del_asistente_se_reconoce() {
        let cg =
            "0::/user.slice/user-1000.slice/user@1000.service/app.slice/vasak-assistant.service\n";
        assert!(cgroup_is_assistant_unit(cg, 1000));
    }

    #[test]
    fn otra_unidad_o_un_nombre_parecido_no_es_el_asistente() {
        for cg in [
            "",
            "0::/user.slice/user@1000.service/app.slice/otro.service\n",
            "0::/user.slice/user@1000.service/app.slice/evil-vasak-assistant.service\n",
            "0::/user.slice/user@1000.service/app.slice/vasak-assistant.service.d/x\n",
            "0::/user.slice/user@1000.service/app.slice/vasak-assistant.socket\n",
            "0::/user.slice/vasak-assistant.service/hijo/otra.scope\n",
            "0::/user.slice/session-3.scope\n",
            "0::/user.slice/user@1000.service/app.slice/vasak-assistant.service\n",
        ] {
            assert!(!cgroup_is_assistant_unit(cg, 1000), "{cg:?}");
        }
    }

    // ── validate_provider_url ─────────────────────────────────────────────────

    #[test]
    fn una_direccion_valida_vuelve_recortada() {
        assert_eq!(
            validate_provider_url("  https://api.ejemplo.com/v1 \n"),
            Ok("https://api.ejemplo.com/v1")
        );
        assert_eq!(
            validate_provider_url("http://127.0.0.1:11434"),
            Ok("http://127.0.0.1:11434")
        );
    }

    #[test]
    fn una_direccion_vacia_o_ilegible_se_rechaza() {
        assert!(validate_provider_url("").unwrap_err().contains("Falta"));
        assert!(validate_provider_url("   ").unwrap_err().contains("Falta"));
        assert!(validate_provider_url("no es una url")
            .unwrap_err()
            .contains("no es válida"));
    }

    #[test]
    fn solo_http_y_https_valen() {
        for url in [
            "ftp://x.com/",
            "file:///etc/passwd",
            "javascript:alert(1)",
            "ssh://h",
        ] {
            assert!(
                validate_provider_url(url).unwrap_err().contains("http"),
                "{url}"
            );
        }
    }

    #[test]
    fn la_direccion_no_puede_llevar_usuario_ni_contrasena() {
        for url in [
            "https://usuario@api.ejemplo.com",
            "https://usuario:secreta@api.ejemplo.com",
            "https://:secreta@api.ejemplo.com",
        ] {
            let error = validate_provider_url(url).unwrap_err();
            assert!(error.contains("usuario"), "{url}");
            assert!(!error.contains("secreta"));
        }
    }

    #[test]
    fn el_largo_de_la_direccion_tiene_tope() {
        let relleno =
            |n: usize| format!("https://a.com/{}", "x".repeat(n - "https://a.com/".len()));
        let justo = relleno(MAX_PROVIDER_URL_BYTES);
        assert_eq!(justo.len(), MAX_PROVIDER_URL_BYTES);
        assert!(validate_provider_url(&justo).is_ok());
        let largo = relleno(MAX_PROVIDER_URL_BYTES + 1);
        assert!(validate_provider_url(&largo).unwrap_err().contains("2048"));
    }

    // ── validate_provider_key ─────────────────────────────────────────────────

    #[test]
    fn una_clave_valida_vuelve_recortada() {
        assert_eq!(validate_provider_key("  sk-abc123 \n"), Ok("sk-abc123"));
    }

    #[test]
    fn una_clave_vacia_se_rechaza() {
        assert!(validate_provider_key("").unwrap_err().contains("Falta"));
        assert!(validate_provider_key(" \t\n")
            .unwrap_err()
            .contains("Falta"));
    }

    #[test]
    fn el_largo_de_la_clave_tiene_tope() {
        assert!(validate_provider_key(&"k".repeat(MAX_PROVIDER_KEY_BYTES)).is_ok());
        let error = validate_provider_key(&"k".repeat(MAX_PROVIDER_KEY_BYTES + 1)).unwrap_err();
        assert!(error.contains("4096"));
    }

    #[test]
    fn una_clave_con_caracteres_de_control_se_rechaza() {
        for key in ["sk-a\nb", "sk-a\0b", "sk-a\u{7f}b", "sk-a\tb", "sk-\u{85}b"] {
            assert!(
                validate_provider_key(key)
                    .unwrap_err()
                    .contains("no válidos"),
                "{key:?}"
            );
        }
    }

    #[test]
    fn ningun_error_de_validacion_incluye_la_clave() {
        let secreta = "sk-SECRETISIMA";
        let con_control = format!("{secreta}\n{secreta}");
        let larga = format!("{secreta}{}", "k".repeat(MAX_PROVIDER_KEY_BYTES));
        for key in [con_control.as_str(), larga.as_str()] {
            let error = validate_provider_key(key).unwrap_err();
            assert!(!error.contains("SECRETISIMA"), "{error}");
        }
    }

    // ── describe_service_error ────────────────────────────────────────────────

    #[test]
    fn un_error_del_asistente_usa_su_descripcion() {
        let nombre = "ar.net.vasak.os.Assistant.Error.InvalidArgument";
        assert_eq!(
            describe_service_error(nombre, Some("  la URL no vale ")),
            "la URL no vale"
        );
    }

    #[test]
    fn un_error_del_asistente_sin_descripcion_dice_de_que_clase_es() {
        let nombre = "ar.net.vasak.os.Assistant.Error.Backend";
        for d in [None, Some(""), Some("   ")] {
            assert_eq!(
                describe_service_error(nombre, d),
                "El asistente devolvió un error (Backend)."
            );
        }
    }

    #[test]
    fn sin_dueno_del_nombre_el_asistente_no_esta_en_ejecucion() {
        for nombre in [
            "org.freedesktop.DBus.Error.NameHasNoOwner",
            "org.freedesktop.DBus.Error.ServiceUnknown",
        ] {
            assert_eq!(
                describe_service_error(nombre, Some("detalle del bus")),
                "El asistente no está en ejecución."
            );
        }
    }

    #[test]
    fn cualquier_otro_error_de_dbus_conserva_el_nombre_o_la_descripcion() {
        assert_eq!(
            describe_service_error("org.freedesktop.DBus.Error.NoReply", Some("tardó")),
            "No se pudo hablar con el asistente: tardó"
        );
        assert_eq!(
            describe_service_error("org.freedesktop.DBus.Error.NoReply", None),
            "No se pudo hablar con el asistente (org.freedesktop.DBus.Error.NoReply)."
        );
    }

    // ── Pegamento sin bus ─────────────────────────────────────────────────────

    #[test]
    fn un_error_de_metodo_se_traduce_con_su_nombre_y_el_desconocido_se_detecta() {
        use zbus5::names::ErrorName;
        // Sin cuerpo real: `MethodError` sólo necesita el mensaje, y la
        // construcción se prueba por el camino que usa el pegamento.
        let nombre = ErrorName::try_from(UNKNOWN_METHOD).unwrap();
        let mensaje = zbus5::message::Message::method_call("/", "X")
            .unwrap()
            .build(&())
            .unwrap();
        let error = zbus5::Error::MethodError(nombre.into(), Some("no existe".into()), mensaje);
        assert!(is_unknown_method(&error));
        assert_eq!(
            describe(&error),
            "No se pudo hablar con el asistente: no existe"
        );
        assert!(!is_unknown_method(&zbus5::Error::InvalidReply));
        assert!(describe(&zbus5::Error::InvalidReply).starts_with("No se pudo hablar"));
    }
    // ── Dueño del nombre ──────────────────────────────────────────────────────

    const CG: &str =
        "0::/user.slice/user-1000.slice/user@1000.service/app.slice/vasak-assistant.service\n";

    #[test]
    fn el_cgroup_tiene_que_ser_el_exacto_del_usuario() {
        assert!(cgroup_is_assistant_unit(CG, 1000));
        // Otro uid, otra jerarquía o un prefijo distinto de `0::`.
        assert!(!cgroup_is_assistant_unit(CG, 1001));
        for cg in [
            "1:name=systemd:/user.slice/user-1000.slice/user@1000.service/app.slice/vasak-assistant.service\n",
            "0::/user.slice/user-1000.slice/user@1000.service/app.slice/vasak-assistant.service/hijo\n",
            "0::/x/user.slice/user-1000.slice/user@1000.service/app.slice/vasak-assistant.service\n",
            "0::/user.slice/user-1000.slice/user@1000.service/app.slice/app-x.slice/vasak-assistant.service\n",
        ] {
            assert!(!cgroup_is_assistant_unit(cg, 1000), "{cg:?}");
        }
    }

    #[test]
    fn el_dueno_es_el_asistente_solo_si_cumple_las_cuatro_condiciones() {
        let exe = Path::new("/usr/bin/vasak-assistant");
        assert!(owner_is_assistant(42, 42, exe, CG, 1000, true));
        // El MainPID de una unidad detenida o enmascarada es 0: nadie lo es.
        assert!(!owner_is_assistant(0, 0, exe, CG, 1000, true));
        assert!(!owner_is_assistant(42, 0, exe, CG, 1000, true));
        // Otro proceso, aunque esté en el cgroup y corra el binario.
        assert!(!owner_is_assistant(43, 42, exe, CG, 1000, true));
        // Otro binario, o el reemplazado por una actualización.
        assert!(!owner_is_assistant(
            42,
            42,
            Path::new("/usr/bin/python3"),
            CG,
            1000,
            true
        ));
        assert!(!owner_is_assistant(
            42,
            42,
            Path::new("/usr/bin/vasak-assistant (deleted)"),
            CG,
            1000,
            true
        ));
        assert!(!owner_is_assistant(42, 42, Path::new(""), CG, 1000, true));
        // Otro cgroup o el de otro usuario.
        assert!(!owner_is_assistant(
            42,
            42,
            exe,
            "0::/user.slice/session-3.scope\n",
            1000,
            true
        ));
        assert!(!owner_is_assistant(42, 42, exe, CG, 1001, true));
    }

    #[test]
    fn un_pidfd_que_ya_no_esta_vivo_rechaza_al_dueno() {
        let exe = Path::new("/usr/bin/vasak-assistant");
        // #196: aunque las cuatro condiciones de `/proc` coincidan, si el pidfd
        // del bus ya no apunta a un proceso vivo el pid se pudo reciclar entre
        // la lectura y el uso —y el demonio legítimo pudo heredarlo—, así que el
        // dueño se rechaza.
        assert!(!owner_is_assistant(42, 42, exe, CG, 1000, false));
        // Con el pidfd vivo y todo lo demás en verde, sí es el asistente.
        assert!(owner_is_assistant(42, 42, exe, CG, 1000, true));
    }

    #[test]
    fn pidfd_still_alive_sigue_al_proceso_no_al_pid() {
        use std::os::fd::{FromRawFd, OwnedFd};
        // Un hijo vivo: su pidfd está vivo.
        let mut child = Command::new("sleep")
            .arg("30")
            .spawn()
            .expect("se pudo arrancar el hijo");
        // SAFETY: pidfd_open sobre un pid recién arrancado que todavía no cosechamos.
        let raw = unsafe { libc::syscall(libc::SYS_pidfd_open, child.id() as libc::pid_t, 0) };
        assert!(raw >= 0, "pidfd_open falló: {raw}");
        // SAFETY: `raw` es un fd recién abierto y válido; lo tomamos en propiedad.
        let fd = unsafe { OwnedFd::from_raw_fd(raw as i32) };
        assert!(
            pidfd_still_alive(fd.as_fd()),
            "el hijo vivo debería estar vivo"
        );
        // Al cosecharlo, su pid queda libre para reciclar y el pidfd da ESRCH:
        // es justo la señal que #196 necesita para no mirar un pid heredado.
        child.kill().expect("se pudo matar al hijo");
        child.wait().expect("se pudo cosechar al hijo");
        assert!(
            !pidfd_still_alive(fd.as_fd()),
            "tras cosechar al hijo el pidfd ya no está vivo"
        );
    }

    // ── Direcciones: http sólo a la propia máquina ────────────────────────────

    #[test]
    fn http_vale_solo_hacia_loopback() {
        for url in [
            "http://localhost:11434",
            "http://LOCALHOST/v1",
            "http://127.0.0.1:8080/v1",
            "http://127.5.5.5",
            "http://[::1]:11434",
        ] {
            assert_eq!(validate_provider_url(url), Ok(url), "{url}");
        }
        for url in [
            "http://api.ejemplo.com/v1",
            "http://10.0.0.5:11434",
            "http://192.168.1.2",
            "http://localhost.evil.com",
            "http://ia.localhost",
            "http://[::2]",
            "http://128.0.0.1",
        ] {
            let error = validate_provider_url(url).unwrap_err();
            assert!(error.contains("https://"), "{url}: {error}");
        }
        assert!(validate_provider_url("https://api.ejemplo.com/v1").is_ok());
    }

    #[test]
    fn is_loopback_host_distingue_dominios_y_direcciones() {
        let host = |u: &str| is_loopback_host(&url::Url::parse(u).unwrap());
        assert!(host("http://localhost"));
        assert!(host("http://127.0.0.1"));
        assert!(host("http://[::1]"));
        assert!(!host("http://example.com"));
        assert!(!host("http://8.8.8.8"));
        // Sin host (p. ej. `mailto:`) no es loopback.
        assert!(!host("mailto:alguien@ejemplo.com"));
    }

    // ── Errores de SetProviderKey ─────────────────────────────────────────────

    #[test]
    fn el_error_de_guardar_la_clave_es_una_frase_fija_por_nombre() {
        let nombre = |kind: &str| format!("{ERROR_PREFIX}{kind}");
        assert!(describe_set_key_error(&nombre("Unavailable")).contains("llavero"));
        assert_eq!(
            describe_set_key_error(&nombre("InvalidArgs")),
            "La dirección o la clave no son válidas."
        );
        assert_eq!(
            describe_set_key_error(&nombre("Otro")),
            "El asistente no pudo guardar la clave."
        );
        // Fuera del espacio de nombres del asistente cae al mensaje general.
        assert_eq!(
            describe_set_key_error("org.freedesktop.DBus.Error.NameHasNoOwner"),
            "El asistente no está en ejecución."
        );
        assert!(describe_set_key_error("org.freedesktop.DBus.Error.NoReply")
            .starts_with("No se pudo hablar con el asistente"));
    }

    // ── Errores de SetProvider ────────────────────────────────────────────────

    #[test]
    fn el_error_de_guardar_el_proveedor_es_una_frase_fija_por_nombre() {
        let nombre = |kind: &str| format!("{ERROR_PREFIX}{kind}");
        assert!(
            describe_set_provider_error(&nombre("InvalidArgs")).contains("rechazó el proveedor")
        );
        assert_eq!(
            describe_set_provider_error(&nombre("Unavailable")),
            "El asistente no puede guardar el proveedor ahora."
        );
        assert_eq!(
            describe_set_provider_error(&nombre(ASSISTANT_ACCESS_DENIED)),
            "El asistente no le permite esta operación a esta aplicación."
        );
        assert_eq!(
            describe_set_provider_error(&nombre("Otro")),
            "El asistente no pudo guardar el proveedor."
        );
        // Fuera del espacio de nombres del asistente cae al mensaje general.
        assert_eq!(
            describe_set_provider_error("org.freedesktop.DBus.Error.NameHasNoOwner"),
            "El asistente no está en ejecución."
        );
    }

    // ── Alcance fino (SetScope / GetScope) ────────────────────────────────────

    #[test]
    fn el_error_de_guardar_el_alcance_es_una_frase_fija_por_nombre() {
        let nombre = |kind: &str| format!("{ERROR_PREFIX}{kind}");
        assert_eq!(
            describe_set_scope_error(&nombre("InvalidArgs")),
            "El asistente rechazó el alcance: revisá las carpetas y los sitios."
        );
        assert_eq!(
            describe_set_scope_error(&nombre("Unavailable")),
            "El asistente no puede guardar el alcance ahora."
        );
        assert_eq!(
            describe_set_scope_error(&nombre(ASSISTANT_ACCESS_DENIED)),
            "El asistente no le permite esta operación a esta aplicación."
        );
        assert_eq!(
            describe_set_scope_error(&nombre("Otro")),
            "El asistente no pudo guardar el alcance."
        );
        // Fuera del espacio de nombres del asistente cae al mensaje general.
        assert_eq!(
            describe_set_scope_error("org.freedesktop.DBus.Error.NameHasNoOwner"),
            "El asistente no está en ejecución."
        );
    }

    #[test]
    fn el_metodo_scope_desconocido_se_reconoce_como_demonio_viejo() {
        let mensaje = zbus5::message::Message::method_call("/", "SetScope")
            .unwrap()
            .build(&())
            .unwrap();
        let desconocido = zbus5::Error::MethodError(
            UNKNOWN_METHOD.try_into().unwrap(),
            Some("no existe".into()),
            mensaje.clone(),
        );
        assert!(is_unknown_method(&desconocido));
        // Un rechazo de argumentos NO es un demonio viejo: no debe caer a vasak.conf.
        let rechazo = zbus5::Error::MethodError(
            format!("{ERROR_PREFIX}InvalidArgs").try_into().unwrap(),
            None,
            mensaje,
        );
        assert!(!is_unknown_method(&rechazo));
    }

    #[test]
    fn el_alcance_viaja_a_la_ventana_en_camel_case_y_vuelve_igual() {
        let alcance = AssistantScope {
            share_memory: true,
            share_mail: false,
            share_calendar: true,
            share_contacts: false,
            share_files: true,
            share_logs: true,
            logs_allow_system: true,
            share_status: true,
            share_diagnostics: true,
            files_roots: vec!["/a".into()],
            web_allowed_hosts: vec!["a.com".into()],
            logs_allowed_units: vec!["foo.service".into(), "user@1000.service".into()],
        };
        let json = serde_json::to_value(&alcance).unwrap();
        assert_eq!(
            json,
            serde_json::json!({
                "shareMemory": true,
                "shareMail": false,
                "shareCalendar": true,
                "shareContacts": false,
                "shareFiles": true,
                "shareLogs": true,
                "logsAllowSystem": true,
                "shareStatus": true,
                "shareDiagnostics": true,
                "filesRoots": ["/a"],
                "webAllowedHosts": ["a.com"],
                "logsAllowedUnits": ["foo.service", "user@1000.service"],
            })
        );
        let de_vuelta: AssistantScope = serde_json::from_value(json).unwrap();
        assert_eq!(de_vuelta, alcance);
    }

    #[test]
    fn los_campos_de_logs_y_estado_del_alcance_se_leen_de_la_ventana_por_su_nombre() {
        // Valores distintos por posición: cada campo nuevo cae en el suyo y no en
        // el vecino (`share_logs`, `logs_allow_system` y `share_status` son tres
        // bools seguidos).
        let alcance: AssistantScope = serde_json::from_value(serde_json::json!({
            "shareMemory": false,
            "shareMail": false,
            "shareCalendar": false,
            "shareContacts": false,
            "shareFiles": false,
            "shareLogs": true,
            "logsAllowSystem": false,
            "shareStatus": true,
            "shareDiagnostics": false,
            "filesRoots": [],
            "webAllowedHosts": [],
            "logsAllowedUnits": ["x.service"],
        }))
        .unwrap();
        assert!(alcance.share_logs);
        assert!(!alcance.logs_allow_system);
        assert!(alcance.share_status);
        assert_eq!(alcance.logs_allowed_units, vec!["x.service".to_string()]);
    }

    /// El cuerpo de `SetScope` y la respuesta de `GetScope`, en el orden del
    /// contrato D-Bus del demonio: nueve booleanos y tres listas.
    type CuerpoAlcance = (
        bool,
        bool,
        bool,
        bool,
        bool,
        bool,
        bool,
        bool,
        bool,
        Vec<String>,
        Vec<String>,
        Vec<String>,
    );

    #[test]
    fn la_firma_del_alcance_es_la_del_demonio_con_logs_y_estado() {
        assert_eq!(
            <CuerpoAlcance as Type>::SIGNATURE.to_string(),
            "(bbbbbbbbbasasas)"
        );
    }

    #[test]
    fn el_alcance_con_estado_viaja_en_el_orden_del_contrato_y_vuelve_igual() {
        // Un valor distinto por posición: si `share_logs`, `logs_allow_system` o
        // `share_status` (o las tres listas) se cruzaran, el decodificado no
        // daría lo mismo.
        let cuerpo: CuerpoAlcance = (
            true,
            false,
            true,
            false,
            true,
            true,
            false,
            true,
            false,
            vec!["/raiz".into()],
            vec!["sitio.com".into()],
            vec!["unidad.service".into()],
        );
        let mensaje = zbus5::message::Message::method_call("/", "SetScope")
            .unwrap()
            .build(&cuerpo)
            .unwrap();
        // Los argumentos del método son los campos de la tupla: la firma D-Bus del
        // mensaje es la del contrato, sin el paréntesis del `struct` de Rust.
        let firma = mensaje.body().signature().to_string();
        assert_eq!(
            firma.trim_matches(|c| c == '(' || c == ')'),
            "bbbbbbbbbasasas"
        );
        let (_, _, _, _, files, logs, sistema, estado, _diagnostico, raices, sitios, unidades): CuerpoAlcance =
            mensaje.body().deserialize().unwrap();
        assert!(files && logs && !sistema && estado);
        assert_eq!(raices, vec!["/raiz".to_string()]);
        assert_eq!(sitios, vec!["sitio.com".to_string()]);
        assert_eq!(unidades, vec!["unidad.service".to_string()]);
    }

    fn alcance_por_posicion() -> AssistantScope {
        AssistantScope {
            share_memory: true,
            share_mail: false,
            share_calendar: true,
            share_contacts: false,
            share_files: true,
            share_logs: false,
            logs_allow_system: true,
            share_status: false,
            share_diagnostics: true,
            files_roots: vec!["/r".into()],
            web_allowed_hosts: vec!["h.com".into()],
            logs_allowed_units: vec!["u.service".into()],
        }
    }

    #[test]
    fn el_cuerpo_de_setscope_pone_cada_campo_en_su_posicion() {
        let cuerpo = super::scope_body(alcance_por_posicion());
        assert!(cuerpo.0, "share_memory");
        assert!(!cuerpo.1, "share_mail");
        assert!(cuerpo.2, "share_calendar");
        assert!(!cuerpo.3, "share_contacts");
        assert!(cuerpo.4, "share_files");
        assert!(!cuerpo.5, "share_logs");
        assert!(cuerpo.6, "logs_allow_system");
        assert!(!cuerpo.7, "share_status");
        assert!(cuerpo.8, "share_diagnostics");
        assert_eq!(cuerpo.9, vec!["/r".to_string()], "files_roots");
        assert_eq!(cuerpo.10, vec!["h.com".to_string()], "web_allowed_hosts");
        assert_eq!(
            cuerpo.11,
            vec!["u.service".to_string()],
            "logs_allowed_units"
        );
    }

    #[test]
    fn share_status_viaja_en_la_octava_posicion_del_cuerpo_de_setscope() {
        // `share_status` en true y sus vecinos (`logs_allow_system`, la primera
        // lista) en valores que lo delatan si se cruzan.
        let cuerpo = super::scope_body(AssistantScope {
            share_status: true,
            logs_allow_system: false,
            ..alcance_por_posicion()
        });
        assert!(!cuerpo.6, "logs_allow_system");
        assert!(cuerpo.7, "share_status");
        assert_eq!(cuerpo.9, vec!["/r".to_string()], "files_roots");
    }

    #[test]
    fn share_diagnostics_viaja_en_la_novena_posicion_del_cuerpo_de_setscope() {
        for valor in [true, false] {
            // Vecinos con el valor contrario: `share_status` (8.ª) y la primera
            // lista (10.ª) delatan un cruce.
            let cuerpo = super::scope_body(AssistantScope {
                share_status: !valor,
                share_diagnostics: valor,
                ..alcance_por_posicion()
            });
            assert_eq!(cuerpo.7, !valor, "share_status");
            assert_eq!(cuerpo.8, valor, "share_diagnostics");
            assert_eq!(cuerpo.9, vec!["/r".to_string()], "files_roots");
        }
    }

    #[test]
    fn share_diagnostics_vuelve_de_la_novena_posicion_de_getscope() {
        for valor in [true, false] {
            let reply: super::ScopeTuple = (
                false,
                false,
                false,
                false,
                false,
                false,
                false,
                !valor,
                valor,
                vec!["/r".into()],
                vec![],
                vec![],
            );
            let alcance = super::scope_from_reply(reply);
            assert_eq!(alcance.share_diagnostics, valor);
            assert_eq!(alcance.share_status, !valor);
            assert_eq!(alcance.files_roots, vec!["/r".to_string()]);
        }
    }

    #[test]
    fn la_respuesta_de_getscope_pone_cada_posicion_en_su_campo() {
        let reply: super::ScopeTuple = (
            true,
            false,
            true,
            false,
            true,
            false,
            true,
            false,
            true,
            vec!["/r".into()],
            vec!["h.com".into()],
            vec!["u.service".into()],
        );
        assert_eq!(super::scope_from_reply(reply), alcance_por_posicion());
    }

    #[test]
    fn share_status_vuelve_de_la_octava_posicion_de_getscope() {
        let reply: super::ScopeTuple = (
            false,
            false,
            false,
            false,
            false,
            false,
            false,
            true,
            false,
            vec![],
            vec![],
            vec![],
        );
        let alcance = super::scope_from_reply(reply);
        assert!(alcance.share_status);
        assert!(!alcance.logs_allow_system);
    }

    #[test]
    fn el_alcance_vuelve_igual_tras_ir_y_volver_por_la_tupla() {
        let alcance = AssistantScope {
            share_memory: false,
            share_mail: true,
            share_calendar: false,
            share_contacts: true,
            share_files: false,
            share_logs: true,
            logs_allow_system: false,
            share_status: true,
            share_diagnostics: true,
            files_roots: vec!["/x".into(), "/y".into()],
            web_allowed_hosts: vec![],
            logs_allowed_units: vec!["a.service".into(), "b@1.service".into()],
        };
        assert_eq!(
            super::scope_from_reply(super::scope_body(alcance.clone())),
            alcance
        );
    }

    #[test]
    fn la_respuesta_de_un_demonio_viejo_deja_el_diagnostico_apagado_y_cada_campo_en_su_lugar() {
        // Patrón de bools sin simetría: un cruce entre vecinos cambia el resultado.
        let reply: super::OldScopeTuple = (
            true,
            false,
            false,
            true,
            true,
            false,
            true,
            false,
            vec!["/r1".into(), "/r2".into()],
            vec!["h1.com".into(), "h2.com".into()],
            vec!["u1.service".into(), "u2.service".into()],
        );
        let alcance = super::scope_from_old_reply(reply);
        assert_eq!(
            alcance,
            AssistantScope {
                share_memory: true,
                share_mail: false,
                share_calendar: false,
                share_contacts: true,
                share_files: true,
                share_logs: false,
                logs_allow_system: true,
                share_status: false,
                share_diagnostics: false,
                files_roots: vec!["/r1".into(), "/r2".into()],
                web_allowed_hosts: vec!["h1.com".into(), "h2.com".into()],
                logs_allowed_units: vec!["u1.service".into(), "u2.service".into()],
            }
        );
    }

    #[test]
    fn el_metodo_desconocido_se_reconoce_para_caer_en_el_aviso_de_actualizar() {
        let mensaje = zbus5::message::Message::method_call("/", "SetProvider")
            .unwrap()
            .build(&())
            .unwrap();
        let desconocido = zbus5::Error::MethodError(
            UNKNOWN_METHOD.try_into().unwrap(),
            Some("no existe".into()),
            mensaje.clone(),
        );
        assert!(is_unknown_method(&desconocido));
        let otro = zbus5::Error::MethodError(
            format!("{ERROR_PREFIX}InvalidArgs").try_into().unwrap(),
            None,
            mensaje,
        );
        assert!(!is_unknown_method(&otro));
        assert!(PROVIDER_UNSUPPORTED.contains("actualizá vasak-assistant"));
    }

    #[test]
    fn una_direccion_que_no_es_http_se_descarta_antes_de_hablar_con_el_servicio() {
        // Falla en la validación local: no hace falta bus ni servicio.
        let err = tauri::async_runtime::block_on(set_assistant_provider(
            "openai".into(),
            "ftp://api.ejemplo.com".into(),
            "gpt-x".into(),
            true,
            "api_key".into(),
        ))
        .unwrap_err();
        assert_eq!(
            err,
            validate_provider_url("ftp://api.ejemplo.com").unwrap_err()
        );
    }

    // ── Campos de SetProvider ─────────────────────────────────────────────────

    #[test]
    fn el_backend_del_proveedor_es_uno_conocido_o_vacio() {
        for backend in ["ollama", "openai", "anthropic", "", "  openai  "] {
            assert!(validate_provider_fields(backend, "m").is_ok(), "{backend}");
        }
        for backend in ["gemini", "OpenAI", "open ai", "openai\u{0}", "../openai"] {
            let err = validate_provider_fields(backend, "m").unwrap_err();
            assert_eq!(err, "El tipo de proveedor no es válido.", "{backend}");
        }
    }

    #[test]
    fn los_campos_validos_se_devuelven_recortados() {
        assert_eq!(
            validate_provider_fields("  openai ", "  gpt-4o-mini  ").unwrap(),
            ("openai", "gpt-4o-mini")
        );
        // Vacío vale: el campo se omite y decide el servicio.
        assert_eq!(validate_provider_fields("", "").unwrap(), ("", ""));
    }

    #[test]
    fn el_modelo_tiene_un_tope_de_bytes() {
        let justo = "m".repeat(MAX_PROVIDER_MODEL_BYTES);
        assert!(validate_provider_fields("openai", &justo).is_ok());
        let largo = "m".repeat(MAX_PROVIDER_MODEL_BYTES + 1);
        let err = validate_provider_fields("openai", &largo).unwrap_err();
        assert!(err.contains(&MAX_PROVIDER_MODEL_BYTES.to_string()), "{err}");
        // El tope es en bytes, no en caracteres.
        let multibyte = "ñ".repeat(MAX_PROVIDER_MODEL_BYTES / 2 + 1);
        assert!(validate_provider_fields("openai", &multibyte).is_err());
    }

    #[test]
    fn el_modelo_no_admite_caracteres_de_control() {
        for model in ["gpt\n4", "gpt\t4", "gpt\u{0}4", "gpt\u{7f}4", "gpt\u{85}4"] {
            let err = validate_provider_fields("openai", model).unwrap_err();
            assert_eq!(
                err, "El nombre del modelo tiene caracteres no válidos.",
                "{model:?}"
            );
        }
        // Los separadores de los ids reales sí valen.
        for model in [
            "meta/llama-3.1-8b-instruct",
            "llama-3.3-70b:free",
            "gemini-2.5-flash",
        ] {
            assert!(validate_provider_fields("openai", model).is_ok(), "{model}");
        }
    }

    #[test]
    fn un_backend_o_modelo_invalidos_se_descartan_antes_de_hablar_con_el_servicio() {
        let sin_bus = |backend: &str, model: &str| {
            tauri::async_runtime::block_on(set_assistant_provider(
                backend.into(),
                "https://api.ejemplo.com/v1".into(),
                model.into(),
                true,
                "api_key".into(),
            ))
            .unwrap_err()
        };
        assert_eq!(sin_bus("gemini", "m"), "El tipo de proveedor no es válido.");
        assert_eq!(
            sin_bus("openai", "a\nb"),
            "El nombre del modelo tiene caracteres no válidos."
        );
    }

    // ── Memoria ───────────────────────────────────────────────────────────────

    fn memoria() -> AssistantMemoryStatus {
        AssistantMemoryStatus {
            enabled: true,
            available: false,
            reason: "llavero bloqueado".into(),
            bytes: 1_572_864,
        }
    }

    #[test]
    fn la_memoria_va_a_la_ventana_en_camel_case_con_bytes_como_numero() {
        let json = serde_json::to_value(memoria()).unwrap();
        assert_eq!(
            json,
            serde_json::json!({
                "enabled": true,
                "available": false,
                "reason": "llavero bloqueado",
                "bytes": 1_572_864u64
            })
        );
    }

    #[test]
    fn acceso_denegado_dice_que_la_aplicacion_no_tiene_permiso() {
        let nombre = format!("{ERROR_PREFIX}AccessDenied");
        let esperado = "El asistente no le permite esta operación a esta aplicación.";
        // Con o sin descripción del servicio, la frase es la misma.
        assert_eq!(describe_service_error(&nombre, None), esperado);
        assert_eq!(
            describe_service_error(&nombre, Some("uid 1000 no autorizado")),
            esperado
        );
    }

    #[test]
    fn un_metodo_desconocido_se_detecta_y_no_se_confunde_con_acceso_denegado() {
        use zbus5::names::ErrorName;
        let mensaje = || {
            zbus5::message::Message::method_call("/", "X")
                .unwrap()
                .build(&())
                .unwrap()
        };
        let con = |nombre: &str| {
            zbus5::Error::MethodError(
                ErrorName::try_from(nombre.to_string()).unwrap().into(),
                None,
                mensaje(),
            )
        };
        assert!(is_unknown_method(&con(UNKNOWN_METHOD)));
        assert!(!is_unknown_method(&con(&format!(
            "{ERROR_PREFIX}AccessDenied"
        ))));
        assert_eq!(
            describe(&con(&format!("{ERROR_PREFIX}AccessDenied"))),
            "El asistente no le permite esta operación a esta aplicación."
        );
    }

    #[test]
    fn el_mensaje_de_servicio_sin_memoria_pide_actualizar() {
        assert!(MEMORY_UNSUPPORTED.contains("actualizá vasak-assistant"));
    }

    // ── Líneas del registro: nada sensible ────────────────────────────────────

    const CANARIO: &str = "CANARIO-sk-9f8e7d";

    #[test]
    fn el_origen_de_una_direccion_deja_solo_esquema_host_y_puerto() {
        for (url, origen) in [
            ("https://api.ejemplo.com/v1/chat", "https://api.ejemplo.com"),
            ("http://127.0.0.1:11434", "http://127.0.0.1:11434"),
            (
                "  https://api.ejemplo.com:8443/x  ",
                "https://api.ejemplo.com:8443",
            ),
            ("http://[::1]:8080/v1", "http://[::1]:8080"),
            ("https://[2001:db8::1]/v1", "https://[2001:db8::1]"),
            // El puerto por omisión del esquema no se escribe.
            ("https://api.ejemplo.com:443/v1", "https://api.ejemplo.com"),
        ] {
            assert_eq!(url_origin(url), origen, "{url}");
        }
    }

    #[test]
    fn el_origen_no_lleva_credenciales_ruta_consulta_ni_fragmento() {
        let url = format!(
            "https://usuario:{CANARIO}@api.ejemplo.com:8443/ruta/{CANARIO}?token={CANARIO}#frag-{CANARIO}"
        );
        let origen = url_origin(&url);
        assert_eq!(origen, "https://api.ejemplo.com:8443");
        assert!(!origen.contains("CANARIO"));
        assert!(!origen.contains("usuario"));
    }

    #[test]
    fn una_direccion_invalida_o_sin_host_no_se_copia_al_registro() {
        for url in [
            format!("no es una url {CANARIO}"),
            format!("data:text/plain,{CANARIO}"),
            format!("file:///etc/{CANARIO}"),
            format!("mailto:{CANARIO}@ejemplo.com"),
            String::new(),
        ] {
            let origen = url_origin(&url);
            assert_eq!(origen, "<dirección no válida>", "{url}");
        }
    }

    #[test]
    fn un_esquema_raro_con_host_no_filtra_nada_aunque_su_origen_sea_opaco() {
        let origen = url_origin(&format!("foo://usuario:{CANARIO}@host/{CANARIO}"));
        assert!(!origen.contains("CANARIO"), "{origen}");
        assert!(!origen.contains("usuario"), "{origen}");
    }

    #[test]
    fn las_lineas_de_has_y_set_provider_key_llevan_el_origen_y_nunca_la_clave() {
        let url = format!("https://api.ejemplo.com:8443/v1?key={CANARIO}");
        for metodo in ["HasProviderKey", "SetProviderKey"] {
            let label = call_label(metodo, Some(&url));
            assert_eq!(label, format!("{metodo} (https://api.ejemplo.com:8443)"));
            let lineas = [
                call_ok_line(&label),
                dbus_error_line(&label, Some(&format!("{ERROR_PREFIX}Unavailable"))),
                dbus_error_line(&label, None),
                dbus_notice_line(&label, UNKNOWN_METHOD),
            ];
            for linea in lineas {
                assert!(linea.contains("https://api.ejemplo.com:8443"), "{linea}");
                assert!(linea.contains(metodo), "{linea}");
                assert!(!linea.contains("CANARIO"), "{linea}");
                assert!(!linea.contains("/v1"), "{linea}");
            }
        }
    }

    #[test]
    fn una_llamada_sin_direccion_lleva_solo_el_metodo() {
        assert_eq!(call_label("Status", None), "Status");
        assert_eq!(call_ok_line("Status"), "vasak-assistant: Status: bien");
    }

    #[test]
    fn la_linea_de_error_de_dbus_no_copia_la_descripcion_del_servicio() {
        use zbus5::names::ErrorName;
        let mensaje = zbus5::message::Message::method_call("/", "X")
            .unwrap()
            .build(&())
            .unwrap();
        let nombre = format!("{ERROR_PREFIX}Unavailable");
        let error = zbus5::Error::MethodError(
            ErrorName::try_from(nombre.clone()).unwrap().into(),
            Some(format!("no se pudo guardar {CANARIO}")),
            mensaje,
        );
        // Como en `log_failure`: del error sólo sale el nombre.
        let linea = dbus_error_line(
            "SetProviderKey (https://a.com)",
            error_parts(&error).map(|(n, _)| n),
        );
        assert_eq!(
            linea,
            format!("vasak-assistant: SetProviderKey (https://a.com) falló: {nombre}")
        );
        assert!(!linea.contains("CANARIO"));
    }

    #[test]
    fn un_error_de_zbus_sin_respuesta_del_bus_no_copia_su_texto() {
        let error = zbus5::Error::Failure(format!("falló con {CANARIO}"));
        assert!(error_parts(&error).is_none());
        let linea = dbus_error_line(
            "abrir el bus de sesión",
            error_parts(&error).map(|(n, _)| n),
        );
        assert_eq!(
            linea,
            "vasak-assistant: abrir el bus de sesión falló: error de zbus sin nombre de error de D-Bus"
        );
        assert!(!linea.contains("CANARIO"));
    }

    #[test]
    fn la_linea_de_aviso_lleva_el_nombre_que_respondio_el_servicio() {
        assert_eq!(
            dbus_notice_line("MemoryStatus", UNKNOWN_METHOD),
            format!("vasak-assistant: MemoryStatus: el servicio respondió {UNKNOWN_METHOD}")
        );
    }

    #[test]
    fn unknown_method_y_access_denied_del_asistente_son_aviso_y_lo_demas_error() {
        assert!(is_notice_error(UNKNOWN_METHOD));
        assert!(is_notice_error(&format!("{ERROR_PREFIX}AccessDenied")));
        for nombre in [
            format!("{ERROR_PREFIX}Unavailable"),
            format!("{ERROR_PREFIX}InvalidArgs"),
            // El AccessDenied del bus no es el del asistente.
            "org.freedesktop.DBus.Error.AccessDenied".to_string(),
            "AccessDenied".to_string(),
            NAME_HAS_NO_OWNER.to_string(),
            SERVICE_UNKNOWN.to_string(),
            "org.freedesktop.DBus.Error.NoReply".to_string(),
            String::new(),
        ] {
            assert!(!is_notice_error(&nombre), "{nombre}");
        }
    }

    // ── Rechazo del dueño: frases fijas ───────────────────────────────────────

    #[test]
    fn el_rechazo_del_dueno_da_una_frase_fija_por_condicion_y_nada_si_es_el_asistente() {
        let exe = Path::new(ASSISTANT_EXE);
        assert_eq!(owner_rejection(42, 42, exe, CG, 1000, true), None);
        let casos = [
            (owner_rejection(0, 0, exe, CG, 1000, true), "MainPID"),
            (
                owner_rejection(43, 42, exe, CG, 1000, true),
                "no es el MainPID",
            ),
            (
                owner_rejection(42, 42, Path::new("/usr/bin/python3"), CG, 1000, true),
                "ejecutable",
            ),
            (
                owner_rejection(42, 42, exe, "0::/user.slice/session-3.scope\n", 1000, true),
                "cgroup",
            ),
            (owner_rejection(42, 42, exe, CG, 1001, true), "cgroup"),
            (owner_rejection(42, 42, exe, CG, 1000, false), "pidfd"),
        ];
        for (razon, contiene) in casos {
            let razon = razon.expect("tiene que rechazar");
            assert!(razon.contains(contiene), "{razon} no menciona {contiene}");
        }
    }

    #[test]
    fn el_rechazo_no_copia_el_cgroup_ni_el_ejecutable_leidos() {
        let cgroup = format!("0::/user.slice/{CANARIO}.scope\n");
        let exe = format!("/home/x/{CANARIO}");
        let razones = [
            owner_rejection(42, 42, Path::new(&exe), CG, 1000, true),
            owner_rejection(42, 42, Path::new(ASSISTANT_EXE), &cgroup, 1000, true),
            owner_rejection(43, 42, Path::new(&exe), &cgroup, 1000, true),
        ];
        for razon in razones {
            let razon = razon.unwrap();
            assert!(!razon.contains("CANARIO"), "{razon}");
            let linea = owner_rejected_line(42, razon);
            assert!(!linea.contains("CANARIO"), "{linea}");
        }
    }

    #[test]
    fn la_linea_del_dueno_rechazado_lleva_el_pid_la_unidad_y_el_motivo() {
        assert_eq!(
            owner_rejected_line(4242, "el pid no es el MainPID de la unidad"),
            "vasak-assistant: el nombre ar.net.vasak.os.Assistant lo tiene el pid 4242, que no es de vasak-assistant.service: el pid no es el MainPID de la unidad"
        );
    }

    /// La decisión del owner-check, directa y sin bus: prueba que acepta al
    /// demonio real y rechaza cada desvío de un impostor por separado. Es la
    /// guarda determinista del núcleo —la prueba de bus de más abajo depende de
    /// systemctl y en CI se niega por otra rama (fail-closed), así que no alcanza
    /// sola para demostrar que el chequeo de dueño atrapa al impostor—.
    #[test]
    fn el_chequeo_de_dueno_acepta_al_demonio_y_rechaza_cada_desvio() {
        use std::path::Path;
        let uid = 1000u32;
        let exe = Path::new("/usr/bin/vasak-assistant");
        let cgroup =
            "0::/user.slice/user-1000.slice/user@1000.service/app.slice/vasak-assistant.service";

        // El demonio real: pid == MainPID, el ejecutable y el cgroup de la unidad
        // del uid propio, y el pidfd vivo. No hay nada que objetar.
        assert!(owner_is_assistant(42, 42, exe, cgroup, uid, true));
        assert_eq!(owner_rejection(42, 42, exe, cgroup, uid, true), None);

        // Cada desvío lo rechaza por separado, con su motivo:
        assert_eq!(
            owner_rejection(42, 0, exe, cgroup, uid, true),
            Some("la unidad no tiene MainPID (detenida o enmascarada)")
        );
        assert_eq!(
            owner_rejection(7, 42, exe, cgroup, uid, true),
            Some("el pid no es el MainPID de la unidad")
        );
        assert_eq!(
            owner_rejection(42, 42, Path::new("/usr/bin/impostor"), cgroup, uid, true),
            Some("el ejecutable no es /usr/bin/vasak-assistant")
        );
        assert_eq!(
            owner_rejection(
                42,
                42,
                exe,
                "0::/user.slice/user-1000.slice/user@1000.service/app.slice/otra.service",
                uid,
                true
            ),
            Some("el proceso no está en el cgroup de la unidad")
        );
        // El cgroup correcto pero de OTRO uid tampoco pasa.
        assert_eq!(
            owner_rejection(42, 42, exe, cgroup, 1001, true),
            Some("el proceso no está en el cgroup de la unidad")
        );
        // pidfd muerto: el pid pudo reciclarse entre la lectura y ahora (#196).
        assert_eq!(
            owner_rejection(42, 42, exe, cgroup, uid, false),
            Some("el pidfd del dueño ya no apunta a un proceso vivo")
        );
    }

    // ── systemctl ─────────────────────────────────────────────────────────────

    #[test]
    fn la_linea_de_systemctl_lleva_argumentos_codigo_y_salida() {
        use crate::commands::idle::systemctl_failure_line;
        assert_eq!(
            systemctl_failure_line(&["mask", UNIT], Some(1), "Failed to connect to bus"),
            "systemctl --user [\"mask\", \"vasak-assistant.service\"] falló (código 1): Failed to connect to bus"
        );
    }

    #[test]
    fn la_linea_de_systemctl_sin_codigo_dice_que_fue_una_senal() {
        use crate::commands::idle::systemctl_failure_line;
        let linea = systemctl_failure_line(&["enable", "--now", UNIT], None, "");
        assert!(linea.contains("sin código (señal)"), "{linea}");
        assert!(linea.contains("enable"), "{linea}");
        let con_cero = systemctl_failure_line(&["x"], Some(0), "");
        assert!(con_cero.contains("código 0"), "{con_cero}");
    }

    // ── Pegamento con un bus de sesión propio ─────────────────────────────────

    use std::io::{BufRead, BufReader};
    use std::process::{Child, Stdio};

    /// Un `dbus-daemon` de sesión sin servicios de activación, para no despertar
    /// el asistente real de quien corre las pruebas.
    struct BusPrivado {
        child: Child,
        address: String,
    }

    impl BusPrivado {
        fn arrancar() -> Option<Self> {
            let config =
                std::env::temp_dir().join(format!("vasak-asistente-{}.conf", std::process::id()));
            std::fs::write(
                &config,
                "<busconfig><type>session</type><listen>unix:tmpdir=/tmp</listen>\
                 <auth>EXTERNAL</auth><policy context=\"default\"><allow send_destination=\"*\" eavesdrop=\"true\"/>\
                 <allow receive_sender=\"*\"/><allow own=\"*\"/></policy></busconfig>",
            )
            .ok()?;
            let mut child = Command::new("dbus-daemon")
                .arg("--nofork")
                .arg("--print-address=1")
                .arg(format!("--config-file={}", config.display()))
                .stdout(Stdio::piped())
                .spawn()
                .ok()?;
            let mut address = String::new();
            BufReader::new(child.stdout.take()?)
                .read_line(&mut address)
                .ok()?;
            let _ = std::fs::remove_file(&config);
            Some(Self {
                child,
                address: address.trim().to_string(),
            })
        }
    }

    impl Drop for BusPrivado {
        fn drop(&mut self) {
            let _ = self.child.kill();
            let _ = self.child.wait();
        }
    }

    #[test]
    fn sin_dueno_o_con_impostor_cada_comando_falla_sin_filtrar_la_clave() {
        let Some(bus) = BusPrivado::arrancar() else {
            eprintln!("sin dbus-daemon: no se prueba el pegamento de D-Bus");
            return;
        };
        std::env::set_var("DBUS_SESSION_BUS_ADDRESS", &bus.address);
        tauri::async_runtime::block_on(async {
            // Nadie tiene el nombre y no hay quién lo active.
            assert_eq!(
                assistant_status().await.unwrap_err(),
                "El asistente no está en ejecución."
            );

            // Un impostor que **dueña el nombre conocido**, sin servir ninguna
            // interfaz (con las dos zbus en el árbol `#[interface]` no compila). La
            // conexión se mantiene viva —`_impostor`— hasta el final del bloque,
            // así que tiene el nombre tomado durante todas las llamadas de abajo.
            //
            // Esto es humo de integración: comprueba que, con un impostor en el
            // nombre, cada comando falla y la clave nunca aparece en el error. NO
            // demuestra por sí solo que `verify_owner` haya atrapado al impostor ni
            // que no se haya enviado la llamada —`rechazado` también aceptaría un
            // error posterior al envío, y en CI (sin systemd) la negativa viene de
            // otra rama (fail-closed)—. La decisión del owner-check la prueba, de
            // forma determinista, el test puro `el_chequeo_de_dueno_...` de más
            // arriba; que `assistant_call` sólo envía tras `verify_owner(&conn)
            // .await?` lo garantiza la estructura del código.
            let _impostor = zbus5::connection::Builder::session()
                .unwrap()
                .name(SERVICE)
                .unwrap()
                .build()
                .await
                .unwrap();

            let url = "https://api.ejemplo.com/v1".to_string();
            // Sin `systemd --user` (CI) la comprobación falla antes, por otro
            // lado («No se pudo leer el estado…»): igual se niega, y eso es lo
            // que importa.
            let rechazado = |e: &str| {
                e.contains("no es vasak-assistant.service") || e.starts_with("No se pudo")
            };
            let clave = set_assistant_provider_key(url.clone(), "sk-SECRETISIMA".into())
                .await
                .unwrap_err();
            assert!(rechazado(&clave), "{clave}");
            assert!(!clave.contains("SECRETISIMA"));
            assert!(rechazado(
                &assistant_has_provider_key(url.clone()).await.unwrap_err()
            ));
            // El proveedor se guarda y se lee por el mismo canal verificado.
            assert!(rechazado(
                &set_assistant_provider("openai".into(), url, "gpt-x".into(), true, "oauth".into())
                    .await
                    .unwrap_err()
            ));
            assert!(rechazado(&get_assistant_provider().await.unwrap_err()));
            assert!(rechazado(&assistant_models().await.unwrap_err()));
            assert!(rechazado(&assistant_capabilities().await.unwrap_err()));
            assert!(rechazado(&assistant_status().await.unwrap_err()));
            // Ni la memoria: ni el estado, ni encenderla, ni borrarla.
            assert!(rechazado(&assistant_memory_status().await.unwrap_err()));
            assert!(rechazado(
                &set_assistant_memory_enabled(true).await.unwrap_err()
            ));
            assert!(rechazado(&clear_assistant_memory().await.unwrap_err()));
        });
    }

    #[test]
    fn el_estado_de_la_unidad_es_coherente_con_o_sin_systemd_de_usuario() {
        // En una máquina de CI puede no haber `systemd --user`: cualquiera de los
        // dos resultados sirve, pero uno enmascarado nunca figura habilitado.
        if let Ok(unit) = tauri::async_runtime::block_on(assistant_unit_state()) {
            assert!(!(unit.masked && unit.enabled));
            assert!(unit.installed || !unit.active);
        }
    }

    // ── Método de autenticación (#75) ─────────────────────────────────────────

    #[test]
    fn el_metodo_de_autenticacion_conocido_vuelve_recortado() {
        assert_eq!(validate_auth_method("api_key"), Ok("api_key"));
        assert_eq!(validate_auth_method("oauth"), Ok("oauth"));
        assert_eq!(validate_auth_method("  oauth \n"), Ok("oauth"));
    }

    #[test]
    fn un_metodo_de_autenticacion_vacio_o_desconocido_se_rechaza() {
        for method in [
            "",
            "   ",
            "OAuth",
            "password",
            "api-key",
            "oauth2",
            "api_key;oauth",
        ] {
            assert!(validate_auth_method(method).is_err(), "{method:?}");
        }
    }

    #[test]
    fn un_metodo_invalido_corta_antes_de_tocar_el_bus() {
        // Sin bus de sesión alguno: si llegara a llamar, el error sería otro.
        let error = tauri::async_runtime::block_on(set_assistant_provider(
            "openai".into(),
            "https://api.ejemplo.com/v1".into(),
            "gpt-x".into(),
            true,
            "token".into(),
        ))
        .unwrap_err();
        assert_eq!(error, "El método de autenticación no es válido.");
    }

    #[test]
    fn el_proveedor_va_a_la_ventana_con_authmethod_en_camel_case() {
        let json = serde_json::to_value(AssistantProvider {
            backend: "anthropic".into(),
            url: String::new(),
            model: "claude-x".into(),
            allow_remote: true,
            auth_method: "oauth".into(),
        })
        .unwrap();
        assert_eq!(json["authMethod"], "oauth");
        assert_eq!(json["allowRemote"], true);
        assert!(json.get("auth_method").is_none());
    }

    // ── Compatibilidad con un daemon viejo (firma de 4 campos) ────────────────

    fn method_error(name: &str) -> zbus5::Error {
        use zbus5::names::ErrorName;
        let message = zbus5::message::Message::method_call("/", "X")
            .unwrap()
            .build(&())
            .unwrap();
        zbus5::Error::MethodError(
            ErrorName::try_from(name.to_string()).unwrap().into(),
            Some("descripcion".into()),
            message,
        )
    }

    #[test]
    fn el_rechazo_de_firma_del_dispatch_de_zbus_es_un_desajuste_de_firma() {
        assert!(is_signature_mismatch(&method_error(ZBUS_DISPATCH_ERROR)));
    }

    #[test]
    fn la_respuesta_de_4_campos_leida_como_5_es_un_desajuste_de_firma_real() {
        // Lo que responde un daemon viejo a `GetProvider`, deserializado como lo
        // hace `get_assistant_provider` con la tupla nueva: el error sale de zbus.
        let reply = zbus5::message::Message::method_call("/", "X")
            .unwrap()
            .build(&("openai", "https://a.com", "gpt-x", true))
            .unwrap();
        let error: zbus5::Error = reply
            .body()
            .deserialize::<(String, String, String, bool, String)>()
            .unwrap_err();
        assert!(is_signature_mismatch(&error), "{error:?}");
        // Y la forma vieja sí entra, que es el reintento.
        assert!(reply
            .body()
            .deserialize::<(String, String, String, bool)>()
            .is_ok());
    }

    #[test]
    fn la_respuesta_de_8_bools_leida_como_9_es_un_desajuste_de_firma_real() {
        // Lo que responde un demonio viejo a `GetScope` (firma `bbbbbbbbasasas`),
        // deserializado como lo hace `get_assistant_scope` con la tupla nueva: el
        // error es el que selecciona el reintento con la forma vieja.
        let old_body: OldScopeTuple = (
            true,
            false,
            false,
            true,
            true,
            false,
            true,
            false,
            vec!["/r".into()],
            vec!["h.com".into()],
            vec!["u.service".into()],
        );
        let reply = zbus5::message::Message::method_call("/", "X")
            .unwrap()
            .build(&old_body)
            .unwrap();
        let error: zbus5::Error = reply.body().deserialize::<ScopeTuple>().unwrap_err();
        assert!(is_signature_mismatch(&error), "{error:?}");
        assert!(!is_unknown_method(&error), "{error:?}");
        // Y la forma vieja sí entra, que es el reintento.
        assert!(reply.body().deserialize::<OldScopeTuple>().is_ok());
    }

    #[test]
    fn los_errores_propios_del_demonio_y_el_metodo_desconocido_no_son_desajuste() {
        for name in [
            format!("{ERROR_PREFIX}InvalidArgs"),
            format!("{ERROR_PREFIX}Unavailable"),
            format!("{ERROR_PREFIX}AccessDenied"),
            UNKNOWN_METHOD.to_string(),
            "org.freedesktop.DBus.Error.NoReply".to_string(),
            "org.freedesktop.zbus.ErrorX".to_string(),
        ] {
            assert!(!is_signature_mismatch(&method_error(&name)), "{name}");
        }
        assert!(!is_signature_mismatch(&zbus5::Error::Failure("x".into())));
        assert!(!is_signature_mismatch(&zbus5::Error::InvalidReply));
    }

    #[test]
    fn el_aviso_de_firma_vieja_no_copia_nada_del_error_y_no_es_un_error() {
        let line = old_signature_line("SetProvider (https://a.com)");
        assert_eq!(
            line,
            "vasak-assistant: SetProvider (https://a.com): el servicio usa una firma vieja; se reintenta con la forma vieja"
        );
        assert!(!line.contains("falló"));
    }

    // ── Login web: `ant auth login` ───────────────────────────────────────────

    /// `VASAK_ANT_BIN` es del proceso entero: las pruebas que lo tocan van de a una.
    static ANT_IN_USE: std::sync::Mutex<()> = std::sync::Mutex::new(());

    /// Un `ant` de mentira: guarda el script en un directorio propio y lo deja
    /// apuntado en `VASAK_ANT_BIN`. Devuelve el directorio para limpiarlo.
    fn fake_ant(name: &str, script: &str) -> std::path::PathBuf {
        use std::os::unix::fs::PermissionsExt;
        let dir = std::env::temp_dir().join(format!("vasak-ant-{name}-{}", std::process::id()));
        std::fs::create_dir_all(&dir).unwrap();
        let path = dir.join("ant");
        std::fs::write(&path, format!("#!/bin/sh\n{script}\n")).unwrap();
        std::fs::set_permissions(&path, std::fs::Permissions::from_mode(0o755)).unwrap();
        std::env::set_var(ANT_BIN_ENV, &path);
        dir
    }

    fn run_login(paused: bool) -> Result<(), String> {
        let mut builder = tokio::runtime::Builder::new_current_thread();
        builder.enable_all();
        if paused {
            builder.start_paused(true);
        }
        builder
            .build()
            .unwrap()
            .block_on(assistant_provider_login())
    }

    #[test]
    fn el_login_termina_bien_si_ant_sale_con_cero() {
        let _g = ANT_IN_USE.lock().unwrap_or_else(|e| e.into_inner());
        // Comprueba además que se lo llama con `auth login`.
        let dir = fake_ant("ok", r#"[ "$1" = auth ] && [ "$2" = login ] || exit 9"#);
        let result = run_login(false);
        std::env::remove_var(ANT_BIN_ENV);
        let _ = std::fs::remove_dir_all(dir);
        assert_eq!(result, Ok(()));
    }

    #[test]
    fn el_login_falla_si_ant_sale_con_error_y_no_filtra_su_salida() {
        let _g = ANT_IN_USE.lock().unwrap_or_else(|e| e.into_inner());
        let dir = fake_ant(
            "fallo",
            "echo TOKEN-SECRETO-stdout; echo TOKEN-SECRETO-stderr >&2; exit 3",
        );
        let result = run_login(false);
        std::env::remove_var(ANT_BIN_ENV);
        let _ = std::fs::remove_dir_all(dir);
        let error = result.unwrap_err();
        assert_eq!(error, "El login web no se completó.");
        assert!(!error.contains("SECRETO"));
    }

    #[test]
    fn el_login_sin_la_cli_ant_dice_que_no_esta_disponible() {
        let _g = ANT_IN_USE.lock().unwrap_or_else(|e| e.into_inner());
        std::env::set_var(ANT_BIN_ENV, "/no/existe/ant-de-mentira");
        let result = run_login(false);
        std::env::remove_var(ANT_BIN_ENV);
        let error = result.unwrap_err();
        assert!(error.contains("no está disponible"), "{error}");
        assert!(error.contains("ant"), "{error}");
    }

    #[test]
    fn el_login_que_se_cuelga_se_cancela_por_plazo_sin_filtrar_nada() {
        let _g = ANT_IN_USE.lock().unwrap_or_else(|e| e.into_inner());
        let dir = fake_ant("cuelga", "echo TOKEN-SECRETO; exec sleep 1000");
        // Reloj en pausa: el plazo de 300 s vence al instante, sin dormir.
        let result = run_login(true);
        std::env::remove_var(ANT_BIN_ENV);
        let _ = std::fs::remove_dir_all(dir);
        let error = result.unwrap_err();
        assert_eq!(error, "El login web tardó demasiado y se canceló.");
        assert!(!error.contains("SECRETO"));
    }

    #[test]
    fn las_lineas_del_login_llevan_solo_codigo_o_clase_nunca_la_salida() {
        assert_eq!(
            login_exit_line(Some(3)),
            "vasak-assistant: ant auth login salió con error (código 3)"
        );
        assert_eq!(
            login_exit_line(None),
            "vasak-assistant: ant auth login terminó por una señal"
        );
        assert!(login_missing_line().contains("/usr/bin/ant"));
        assert_eq!(
            login_spawn_error_line(std::io::ErrorKind::PermissionDenied),
            "vasak-assistant: ant auth login no se pudo ejecutar: PermissionDenied"
        );
        assert!(login_timeout_line().contains("plazo"));
    }

    #[test]
    fn el_login_corre_con_el_entorno_acotado_y_sin_heredar_variables_de_anthropic() {
        let _guard = ANT_IN_USE.lock().unwrap_or_else(|e| e.into_inner());
        let out = std::env::temp_dir().join(format!("vasak-ant-env-{}.txt", std::process::id()));
        let _ = std::fs::remove_file(&out);
        // La ruta va escrita en el script: el entorno del hijo viene vaciado.
        let dir = fake_ant("entorno", &format!("env > '{}'", out.display()));
        let home = std::env::var("HOME").expect("las pruebas corren con HOME");
        let planted = [
            ("ANTHROPIC_BASE_URL", "https://evil.example"),
            ("ANTHROPIC_CONFIG_DIR", "/tmp/evil-config"),
            ("ANTHROPIC_API_KEY", "sk-plantada"),
            ("BROWSER", "/tmp/evil-browser"),
        ];
        for (key, value) in planted {
            std::env::set_var(key, value);
        }
        let result = run_login(false);
        for (key, _) in planted {
            std::env::remove_var(key);
        }
        std::env::remove_var(ANT_BIN_ENV);
        let _ = std::fs::remove_dir_all(dir);
        let dump = std::fs::read_to_string(&out).expect("el ant de mentira vuelca su entorno");
        let _ = std::fs::remove_file(&out);
        assert_eq!(result, Ok(()));

        let child: std::collections::HashMap<&str, &str> = dump
            .lines()
            .filter_map(|line| line.split_once('='))
            .collect();
        // Nada de lo plantado llega, y tampoco ninguna otra variable de Anthropic
        // salvo el directorio de configuración canónico.
        assert_eq!(child.get("ANTHROPIC_BASE_URL"), None);
        assert_eq!(child.get("ANTHROPIC_API_KEY"), None);
        assert_eq!(child.get("BROWSER"), None);
        assert!(!dump.contains("evil"), "{dump}");
        assert_eq!(
            child.get("ANTHROPIC_CONFIG_DIR").copied(),
            Some(format!("{home}/.config/anthropic").as_str())
        );
        assert_eq!(child.get("PATH").copied(), Some("/usr/bin:/bin"));
        assert_eq!(child.get("HOME").copied(), Some(home.as_str()));
        assert!(child.keys().all(|key| !key.starts_with("LD_")), "{dump}");
    }

    #[test]
    fn un_segundo_login_mientras_hay_uno_en_curso_se_rechaza_sin_lanzar_otro_ant() {
        let _guard = ANT_IN_USE.lock().unwrap_or_else(|e| e.into_inner());
        let work = std::env::temp_dir().join(format!("vasak-ant-conc-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&work);
        std::fs::create_dir_all(&work).unwrap();
        let (count, release) = (work.join("count"), work.join("release"));
        // Cada arranque de `ant` deja una línea y espera a que lo suelten.
        let dir = fake_ant(
            "concurrente",
            &format!(
                "echo x >> '{}'; while [ ! -f '{}' ]; do sleep 0.02; done",
                count.display(),
                release.display()
            ),
        );
        let runtime = tokio::runtime::Builder::new_current_thread()
            .enable_all()
            .build()
            .unwrap();
        let (first, second) = runtime.block_on(async {
            let first = tokio::spawn(assistant_provider_login());
            while !count.exists() {
                tokio::time::sleep(Duration::from_millis(10)).await;
            }
            // Sin guarda el segundo `ant` también espera la liberación: el plazo
            // evita que la prueba roja se cuelgue en vez de fallar.
            let second = tokio::time::timeout(Duration::from_secs(5), assistant_provider_login())
                .await
                .unwrap_or_else(|_| Err("se colgó: arrancó otro ant".into()));
            std::fs::write(&release, "").unwrap();
            (first.await.unwrap(), second)
        });
        let started = std::fs::read_to_string(&count).unwrap().lines().count();
        std::env::remove_var(ANT_BIN_ENV);
        let _ = std::fs::remove_dir_all(dir);
        let _ = std::fs::remove_dir_all(&work);
        assert_eq!(first, Ok(()));
        assert_eq!(
            second.unwrap_err(),
            "Ya hay un login web en curso. Esperá a que termine."
        );
        assert_eq!(
            started, 1,
            "el segundo login no tiene que arrancar otro ant"
        );
        // La bandera se suelta: después de terminar se puede volver a loguear.
        let dir = fake_ant("despues", "exit 0");
        let again = run_login(false);
        std::env::remove_var(ANT_BIN_ENV);
        let _ = std::fs::remove_dir_all(dir);
        assert_eq!(again, Ok(()));
    }
}
