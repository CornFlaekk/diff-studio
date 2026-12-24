# DIFF Studio

Aplicación estática en español para comparar dos textos, revisar diferencias por bloques, escoger qué versión conservar en cada cambio y descargar o copiar el resultado final. Incluye navegación entre cambios y un minimapa de sus posiciones para recorrer archivos largos.

## Privacidad

- La comparación y las decisiones se procesan en el navegador; el código de la app no envía el contenido a un servidor ni lo guarda en almacenamiento persistente.
- Los archivos se leen localmente. La aplicación rechaza archivos mayores de 2 MB cada uno, textos pegados que superen 4 MB en conjunto, contenido con bytes NUL y archivos que no sean UTF-8 válido.
- Las descargas y la copia al portapapeles se realizan localmente. No se necesitan cuentas, API ni servicios externos.
- No se hacen solicitudes a terceros: las tipografías van empaquetadas con la aplicación, sin Google Fonts.

## Desarrollo y pruebas

Requiere Node.js 20 o posterior y npm.

```sh
npm ci
npm test
npm run dev
```

Crear y previsualizar el paquete de producción:

```sh
npm run build
npm run preview
```

La biblioteca `diff` (jsdiff) realiza la comparación de líneas y Vite empaqueta sus dependencias en los archivos estáticos: no se necesita una CDN de JavaScript en tiempo de ejecución.

## Publicación en GitHub Pages

El sitio estático se sirve desde la carpeta `/docs` de la rama `main`; el build de Vite genera ahí los archivos listos para publicar.

1. Ejecuta `npm ci`, `npm test` y `npm run build`.
2. En el repositorio, abre **Settings → Pages** y selecciona **Deploy from a branch**, rama `main`, carpeta `/docs`.
3. Confirma que GitHub Pages queda habilitado. La URL es `https://CornFlaekk.github.io/diff-studio/`.

Para actualizar el sitio, compila de nuevo y confirma en Git los cambios de código y de `docs/`. El despliegue no necesita un workflow de Actions; el único que hay etiqueta las versiones.

## Versiones

La página muestra junto al nombre la versión de `package.json`, y cada versión publicada tiene su tag en GitHub.

1. Antes de publicar un cambio, sube la versión con `npm version minor --no-git-tag-version` (o `patch` si solo corrige errores).
2. Ejecuta `npm run build`: `npm test` falla si `docs/` no contiene esa versión.
3. Al llegar a `main`, el workflow `release.yml` crea el tag `vX.Y.Z` y su release. Si el tag ya existe, no hace nada.

## Supuestos

- “Texto” significa UTF-8; archivos binarios y codificaciones distintas de UTF-8 se rechazan en vez de interpretarse.
- Cada bloque contiguo de líneas diferentes es una decisión independiente. Las líneas idénticas que separan bloques se conservan automáticamente.
- Un cambio que no se ha resuelto se omite de la vista previa combinada; la descarga final permanece deshabilitada hasta resolver todos los cambios.
- Lo único que se guarda en el navegador son el estilo, los colores y el modo claro u oscuro que elijas. No hay telemetría, analítica ni sincronización.
- La aplicación estática no realiza solicitudes de red desde el navegador; sus recursos y dependencias están empaquetados localmente.

## Navegación y elección

- Cada versión tiene su color, el mismo en los textos, en los botones y en el mapa.
- La página sigue el modo claro u oscuro del sistema; el botón de la cabecera lo cambia. En «Apariencia» se elige el estilo («Dos mitades» o «Rotulador») y los colores («Coral y menta», «Ciruela y turquesa» o «Gris y violeta»).
- La barra de navegación queda siempre visible. «Anterior», «Siguiente» y «Pendiente» saltan entre los cambios.
- Atajos: `J` / `K` cambio siguiente / anterior, `N` siguiente pendiente, `←` / `→` conservar la versión original / nueva, `U` deshacer.
- Al elegir una versión se avanza al siguiente cambio pendiente; se puede desactivar con «Avanzar al elegir».
- Dentro de una línea modificada se resaltan las palabras que cambian. Un clic en un fragmento conserva solo esa parte y permite mezclar las dos versiones; si el cambio estaba sin resolver, el resto se toma de la otra versión.
- «Todo original» y «Todo nuevo» resuelven de una vez los cambios pendientes, sin tocar los ya elegidos.
- Las líneas sin cambios se pliegan, salvo unas pocas de contexto. «Ver todo el texto» las muestra todas.
- El mapa lateral muestra dónde están los cambios y permite saltar a cualquier punto.
- Se puede abrir o arrastrar cualquier archivo de texto UTF-8, sea cual sea su extensión. La descarga conserva la extensión del archivo comparado, o `.txt` si el texto se pegó.
- Copiar y descargar se habilitan cuando todas las decisiones están resueltas.
