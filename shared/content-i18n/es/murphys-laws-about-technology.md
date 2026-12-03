---
locale: es
slug: murphys-laws-about-technology
source_file: murphys-laws-about-technology.md
source_hash: 9304bb9f71942550b82554567ba0931e118884d78c2f9ba22638e7f7424ac1ad
source_version: 1.0.0
translated_by: translation service
reviewed_by: babelcraft
reviewed_on: 2026-12-03
native_reviewed_by: Santiago
native_reviewed_on: 2026-12-03
title: Leyes de Murphy sobre tecnología
description: Leyes de Murphy sobre tecnología, software y sistemas.
---

# Leyes de Murphy sobre tecnología

La tecnología le da a la Ley de Murphy más sitios donde esconderse. Un fallo puede empezar en el código, la configuración, las dependencias, el hardware, la red, los permisos o la documentación.

## Patrones tecnológicos habituales

- El entorno donde todo funciona en local no es el entorno de despliegue.
- El error desaparece cuando alguien está mirando.
- La migración va bien hasta que necesitas revertirla.

## Leyes que acabas conociendo si trabajas en ingeniería

- **Ley de Hofstadter.** Siempre lleva más tiempo del que esperas, incluso si tienes en cuenta la ley de Hofstadter. Es la respuesta habitual a una estimación optimista.
- **Regla del noventa-noventa.** El primer 90 % del código ocupa el primer 90 % del tiempo. El 10 % restante ocupa el otro 90 %. Se atribuye a Tom Cargill, de Bell Labs.
- **Ley de Brooks.** Añadir personas a un proyecto de software atrasado lo retrasa aún más: hay que incorporar a esas personas y aumenta el esfuerzo de coordinación.
- **Ley de Conway.** Las organizaciones diseñan sistemas que reflejan su propia estructura de comunicación. Melvin Conway lo describió en 1968.

## Por qué falla así la tecnología

Los sistemas complejos fallan por las uniones. Cada componente puede funcionar bien por separado y fallar al interactuar con otro. Las configuraciones que se desvían, las dependencias ocultas y los procedimientos de recuperación sin probar aparecen en los puntos de contacto entre equipos y herramientas.

Por eso los fallos también parecen personales. La parte que probaste funcionó. Se estropeó la que no probaste o la que ni siquiera sabías que existía.

## Diseñar para lo inevitable

Los buenos sistemas tecnológicos cuentan con que habrá fallos. Hacen que los errores se vean, que se puedan revertir y que el sistema se pueda recuperar. Aquí la Ley de Murphy es un principio operativo.

- Prueba la restauración además de la copia de seguridad.
- Haz que los despliegues se puedan revertir y ensaya la reversión.
- Configura alertas para los síntomas que perciben los usuarios, además de para las causas que hayas previsto.
- Anota en qué supuestos se basa cada estimación para que puedan ponerse en duda.

Lo mismo vale para planificar. La [guía de gestión de proyectos](/murphys-law-project-management) explica cómo dejar margen en el presupuesto para los imprevistos. Con la [calculadora de la Ley de Sod](/calculator/sods-law) puedes comprobar cómo influyen la urgencia, la complejidad y la destreza en la probabilidad de que una tarea salga mal.

## Sigue explorando

- [Ejemplos de tecnología](/examples/tech)
- [Leyes de Murphy sobre tecnología](/category/murphys-technology-laws)
- [Calculadora de la Ley de Sod](/calculator/sods-law)
