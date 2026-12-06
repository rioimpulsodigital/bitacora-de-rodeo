# 🐎 Bitácora de Rodeo

> Plataforma SaaS modular para la gestión de trabajo en terreno.

Bitácora de Rodeo es una plataforma en desarrollo orientada a la gestión de operativos en terreno. Su arquitectura modular permite administrar distintos tipos de actividades mediante módulos especializados, compartiendo un mismo núcleo de aplicación.

Actualmente el proyecto se encuentra en desarrollo activo y utiliza una arquitectura basada en HTML, CSS y JavaScript Vanilla, con Google Apps Script y Google Sheets como backend temporal. La persistencia de datos migrará progresivamente a Supabase.

---

# 🎯 Objetivo

Construir una plataforma SaaS que permita registrar, organizar y gestionar operativos de trabajo en terreno de forma simple, rápida y completamente digital.

El objetivo es reemplazar planillas manuales y registros en papel por una solución escalable, preparada para múltiples áreas de trabajo.

---

# 🚀 Estado del proyecto

**Fase:** Desarrollo activo

## Módulos implementados

- ✅ Selector de módulos
- ✅ Rescate Equino Municipalidad

## Módulos en desarrollo

- 🚧 Proyecto Recuperación de Rodeo

## Módulos planificados

- Gestión Ganadera
- Inspecciones de Campo
- Servicios Técnicos
- Agricultura
- Nuevos módulos especializados

---

# 🏗 Arquitectura

Frontend

- HTML5
- CSS3
- JavaScript Vanilla

Backend (actual)

- Google Apps Script
- Google Sheets

Backend (futuro)

- Supabase

Control de versiones

- Git
- GitHub

---

# 📱 Funcionalidades

## Rescate Equino Municipalidad

- Registro de jornadas
- Registro de animales
- Fichas clínicas
- Informes digitales

## Proyecto Recuperación de Rodeo

- Registro de campañas sanitarias
- Intervenciones por animal
- Gestión mediante caravanas
- Historial de registros

---

# 📌 Filosofía del proyecto

Bitácora de Rodeo no fue concebido como una aplicación para un único cliente.

Su diseño busca construir una plataforma modular donde diferentes áreas de trabajo puedan compartir una misma arquitectura y una misma experiencia de usuario.

Cada módulo representa un dominio específico, mientras que el núcleo de la aplicación permanece común para todos.

---

# 🛣 Roadmap

## Etapa 1

- Selector de módulos
- Rescate Equino
- Proyecto Recuperación de Rodeo

## Etapa 2

- Migración completa a Supabase
- Autenticación
- Base de datos relacional
- API propia

## Etapa 3

- Gestión de usuarios
- Equipos de trabajo
- Dashboard
- Estadísticas

## Etapa 4

- Plataforma SaaS multiempresa
- Panel administrativo
- Facturación
- Configuración de módulos

---

# 📂 Estructura del proyecto

```
bitacora-de-rodeo/
│
├── index.html
├── assets/
│   ├── css/
│   ├── js/
│   ├── img/
│   └── icons/
│
├── docs/
│
├── README.md
│
└── LICENSE
```

---

# 👨‍💻 Desarrollo

Proyecto desarrollado por **Rio Impulso Digital**.

---

# 📄 Licencia

Este proyecto se distribuye bajo la licencia MIT.

Consulta el archivo `LICENSE` para más información.

## Publicación web (BIT-79)

El artefacto saneado de Cloudflare Pages se genera con `node scripts/build-pages.mjs` y se publica desde `dist/pages-public`. Los auxiliares de desarrollo y pruebas permanecen versionados, fuera del artefacto público.
