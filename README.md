# vasak-settings — Configuración del sistema de VasakOS

Ventana única de ajustes (single-instance) que agrupa todas las secciones del
sistema: red, pantalla, audio, energía, apariencia, cuentas, privacidad,
actualizaciones, asistente, accesos directos, tiempo de pantalla, Wayfire y
más. Tauri 2 (Rust + Vue 3), una ventana, navegación por categorías.

## Qué configura hoy, según el código

| Categoría | Vistas (archivos en `src/views/`) | Qué toca |
|---|---|---|
| **Red** | `NetworkWifiView`, `NetworkVpnView`, `NetworkBluetoothView` | Wi-Fi (escaneo, conectar, olvidar, hotspot), VPN (importar/borrar), Bluetooth (emparejar, audio, envío de archivos) |
| **Pantalla** | `MonitorsView`, `DisplayBrightnessView`, `WallpaperView` | Disposición/resolución/escala/rotación, brillo (interno + DDC/CI externo), fondos (imagen, color, carrusel, video con ffmpeg) |
| **Audio** | `MultimediaAudioView`, `MultimediaAudioInputView` | Salidas/entradas PipeWire, volumen, mute, default, ecualizador (si `vasak-wireplumber-modules`), micrófono |
| **Energía** | `PowerView`, `BatteryView` (en `battery.rs`) | Perfil (`power-profiles-daemon`), batería (UPower), suspensión, brillo adaptativo, `wlsunset` (noche) |
| **Apariencia** | `AppearanceThemeView`, `AppearancePanelView`, `AppearanceWindowsView`, `AppearanceDesktopView`, `AppearanceFontsView`, `IconPacksView`, `CursorsView` | Tema (claro/oscuro/sistema), acento, radio, panel, decoración de ventanas, fuentes, paquetes de iconos, cursores |
| **Cuentas en línea** | `OnlineAccountsView` | Google (Graph/People/Drive), Microsoft (Graph/EWS), IMAP/SMTP, CalDAV/CardDAV — OAuth + descubrimiento autoconfig |
| **Asistente (Lince)** | `AssistantView` | Chat local, modelos, memoria de grafos, permisos (desde `vasak-assistant`) |
| **Actualizaciones** | `ActualizacionesView` | Consulta `vasak-update --json`, muestra paquetes, configura aviso (timer systemd) |
| **Privacidad / Seguridad** | `PrivacySecurityView`, `PermissionsView`, `LockScreenView`, `LoginScreenView` | Portal de permisos (`vasak-permissions`), bloqueo de sesión, pantalla de acceso, datos de uso |
| **Accesibilidad / Entrada** | `LanguageKeyboardView`, `ShortcutsView`, `GameModeView`, `FastfetchView`, `CursorsView` | Idioma/teclado, atajos globales, modo juego, editor Fastfetch, tema de cursores |
| **Tiempo de pantalla** | `ScreenTimeView` | Uso por app/día/hora/categoría (desde `vasak-health-service`) |
| **Usuarios** | `UsersView` | Gestión de usuarios locales (systemd-homed / `useradd`) |
| **Wayfire** | `WayfireAppearanceView`, `WayfireWindowsView`, `WayfireWorkspacesView`, `WayfireInputView`, `WayfirePluginsView`, `WayfireEffectsView`, `WayfireAutostartView`, `WayfireConfigView`, `WayfireIniView` | Configuración completa del compositor (INI + plugins) |
| **Dispositivos** | `PhoneDevicesView` (KDE Connect / `vasak-connect`), `DefaultAppsView`, `IconPacksView` | Teléfono emparejado, apps por defecto XDG, iconos |

## Instalación

```bash
# Arch Linux (repo propio)
git clone https://github.com/Vasak-OS/PKGBUILDS.git
cd PKGBUILDS/vasak-settings-git
makepkg -si
```

`depends` reales (auditados con `readelf -d` + runtime): `cairo`, `desktop-file-utils`, `gdk-pixbuf2`, `glib2`, `gtk3`, `hicolor-icon-theme`, `libsoup3`, `webkit2gtk-4.1`, `dbus`, `ddcutil`, `glibc`, `libgcc`, `upower`, `ffmpeg`, `xdg-utils`, `wlr-randr`, `fastfetch`.

`optdepends`: `vasak-update` (aviso de actualizaciones), `ddcutil` (brillo externo), `wlsunset` (noche), `power-profiles-daemon` (perfiles de energía), `vasak-assistant` (pantalla Asistente — no viene de fábrica).

## Desarrollo

### Requisitos

- **Rust** stable + `cargo`
- **Bun** ≥ 1.1
- Sistema: `libwebkit2gtk-4.1-dev`, `lld`, `build-essential`

### Comandos

| Comando | Qué hace |
|---|---|
| `bun install --frozen-lockfile` | Instala dependencias JS exactas del lockfile |
| `bun run dev` | Vite dev server |
| `bun run build` | `vue-tsc --noEmit` + Vite build |
| `bun run preview` | Sirve el build de Vite |
| `bun run tauri dev` | App Tauri contra Vite dev |
| `bun run tauri build` | Empaqueta (`.deb` según `tauri.conf.json`) |
| `bun test` | Pruebas frontend (bun:test) |
| `bun run lint` / `lint:fix` / `format` | Biome |
| `bun run secciones` | Genera `packaging/secciones.json` (catálogo para `vasak-prism`) |

Backend Rust:

```bash
cargo build --manifest-path src-tauri/Cargo.toml
cargo test --manifest-path src-tauri/Cargo.toml --locked
```

### Estructura real

```
vasak-settings/
├── src/                         # Frontend Vue 3
│   ├── App.vue                  # Raíz: single-instance, carga config/tema/i18n
│   ├── main.ts                  # Plugins, CSP, router, single-instance guard
│   ├── assets/main.css          # Tailwind + tokens + variables de tema
│   ├── layouts/WindowAppLayout.vue
│   ├── routes/                  # Hash router por sección
│   ├── views/                   # 35+ vistas (tabla arriba)
│   ├── components/              # Controles reutilizables (sliders, toggles, selectores...)
│   ├── composables/             # useSettings, useNetwork, useAudio, useDisplay, usePower...
│   ├── services/                # AudioService, DisplayService, NetworkService, PowerService...
│   ├── config/                  # Esquemas de config-manager (claves, validadores, defaults)
│   ├── types/                   # Tipos TypeScript del backend
│   └── utils/                   # Helpers (formato, conversión, validación)
├── src-tauri/                   # Backend (crate `vasak-settings`, lib `vasak_settings_lib`)
│   ├── src/
│   │   ├── lib.rs               # Arranque, single-instance, registro de 30+ comandos Tauri
│   │   ├── main.rs              # Entrada binaria
│   │   ├── commands/            # 30 módulos de comandos (audio, monitors, wallpaper_*, network_*, power, accounts, assistant, game_mode, screen_time, permissions, wayfire_*, etc.)
│   │   ├── audio.rs             # PipeWire/Pulse: sinks/sources, volumen, default, ecualizador
│   │   ├── wallpaper_cli.rs     # Preparación de video (ffmpeg → resolución/fps/sin audio)
│   │   ├── logger.rs            # Logging estructurado
│   │   └── structs.rs           # Tipos compartidos
│   ├── locales/en.yml, es.yml   # Traducciones
│   ├── capabilities/            # Capacidades Tauri
│   └── tauri.conf.json          # productName, identifier, versión, bundle .deb
├── packaging/
│   └── secciones.json           # Catálogo de secciones para vasak-prism (generado por `bun run secciones`)
├── tests/                       # Pruebas frontend (bun test)
└── .github/workflows/ci.yml     # CI compartido (app.yml)
```

## Interfaces y comandos

No expone D-Bus propio. La configuración se hace vía **comandos Tauri** (30+ módulos en `src-tauri/src/commands/`) que el frontend llama a través de `invoke`. Ejemplos:

- `audio::get_sinks`, `audio::set_default_sink`, `audio::set_volume`, `audio::get_equalizer`, `audio::set_equalizer`
- `monitors::get_outputs`, `monitors::set_mode`, `monitors::set_scale`, `monitors::set_brightness` (interno + `ddcutil` CLI)
- `wallpaper_assets::list`, `wallpaper_video::prepare`, `wallpaper_colors::get_accent_from_wallpaper`
- `network_wifi::scan`, `network_wifi::connect`, `network_bluetooth::pair`, `network_vpn::import`
- `power::get_profile`, `power::set_profile`, `power::get_battery`
- `online_accounts::add_google`, `online_accounts::add_microsoft`, `online_accounts::add_imap`, `online_accounts::discover_autoconfig`
- `assistant::chat`, `assistant::get_models`, `assistant::get_memory`
- `screen_time::get_usage`, `screen_time::get_categories`
- `wayfire_ini::read`, `wayfire_ini::write`, `wayfire_plugins::list`, `wayfire_plugins::set_enabled`
- `actualizaciones::check`, `actualizaciones::get_config`, `actualizaciones::set_config`
- `permissions::get_permissions`, `permissions::set_permission`
- `fastfetch::preview`, `fastfetch::save`
- `game_mode::get_status`, `game_mode::toggle`

## Configuración

No hay archivo TOML propio. La configuración vive en:

- **`tauri-plugin-config-manager`** → esquemas en `src/config/` (claves, validadores, defaults). El frontend reacciona a cambios en runtime.
- **`tauri-plugin-store`** → estado persistente de UI (sección abierta, expandidos, etc.).
- **Idioma**: `src-tauri/locales/{en,es}.yml`, idioma inicial desde `LC_ALL`/`LC_MESSAGES`/`LANG` (fallback español).
- **Catálogo de secciones**: `packaging/secciones.json` (generado por `bun run secciones`), instalado en `/usr/share/vasak-settings/secciones.json` para que `vasak-prism` lo lea.

## Pruebas y calidad

```bash
# Frontend (como en CI)
bun test

# Lint
bunx --bun biome check .

# Tipos
bunx vue-tsc --noEmit

# Backend Rust (lo que corre CI)
cargo test -p vasak-settings --locked
```

CI (`.github/workflows/ci.yml` → workflow compartido `app.yml`):
- `bibliotecas_cortan: true` y `candado_corta: true` (falla si `bun.lock` o `Cargo.lock` quedaron atrás).
- `pruebas_rust: -p vasak-settings` (corre la suite Rust del crate y mide cobertura).
- `paquetes_rust`: `libwebkit2gtk-4.1-dev`, `lld`, `build-essential`.

## Empaquetado

- **Arch**: `PKGBUILDS/vasak-settings-git/PKGBUILD` → paquete `vasak-settings` (versión 0.72.0).
- **Debian**: `.deb` desde `tauri build` (config en `src-tauri/tauri.conf.json`).
- **Recursos instalados**: locales (`/usr/share/vasak-settings/locales/`), `secciones.json` (`/usr/share/vasak-settings/secciones.json`).

## Contribuir

- [Guía de contribución](https://github.com/Vasak-OS/.github/blob/main/CONTRIBUTING.md)
- [Plantillas de issues](https://github.com/Vasak-OS/.github/tree/main/.github/ISSUE_TEMPLATE)
- [Seguridad](https://github.com/Vasak-OS/.github/blob/main/SECURITY.md)
- [Avisos](https://github.com/Vasak-OS/.github/blob/main/AVISOS.md)
- Reglas del taller: [AGENTS.md](https://github.com/Vasak-OS/workspace/blob/main/AGENTS.md)

## Licencia

`GPL-3.0` — Copyright © 2026 **Vasak-OS Contributors**