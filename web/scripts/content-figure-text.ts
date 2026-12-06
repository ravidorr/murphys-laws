// The alt text and caption of a page's photo (see src/utils/content-figures.ts) in each language. They are
// only needed when a translated page is generated, so they live with the build scripts and stay out of the
// app bundle. A locale with no entry shows the English text.

import type { ContentFigureText } from '../src/utils/content-figures.ts';

export const CONTENT_FIGURE_TEXT: Record<string, Record<string, ContentFigureText>> = {
  'origin-story': {
    de: {
      alt: 'Schwarz-Weiß-Foto einer Versuchsperson mit Helm auf einem Raketenschlitten, um den sich Crewmitglieder in Hüten und Jacken versammeln.',
      caption: 'Vorbereitungen für einen Raketenschlittentest, jene Art von Luftwaffenexperiment, bei der Murphys Gesetz entstand.'
    },
    es: {
      alt: 'Fotografía en blanco y negro de un sujeto de pruebas con casco sentado en un trineo cohete, rodeado de personas con sombrero y chaqueta.',
      caption: 'Preparativos de una prueba con trineo cohete, el tipo de experimento de la Fuerza Aérea en el que nació la ley de Murphy.'
    },
    fr: {
      alt: "Photo en noir et blanc d'un sujet d'essai casqué, assis sur un traîneau-fusée, entouré de personnes en chapeau et en veste.",
      caption: "Préparatifs d'un essai sur traîneau-fusée, le genre d'expérience de l'armée de l'air où est née la loi de Murphy."
    },
    id: {
      alt: 'Foto hitam putih seorang subjek uji berhelm yang duduk di atas kereta luncur roket, dikelilingi orang-orang bertopi dan berjaket.',
      caption: 'Persiapan uji kereta luncur roket, jenis percobaan Angkatan Udara tempat Hukum Murphy lahir.'
    },
    ja: {
      alt: 'ヘルメットをかぶった被験者がロケットそりに座り、帽子とジャケット姿の人たちが周りに集まっている白黒写真。',
      caption: 'ロケットそり試験の準備の様子。マーフィーの法則が生まれたような、空軍の実験です。'
    },
    pt: {
      alt: 'Fotografia a preto e branco de um sujeito de teste com capacete sentado num trenó-foguete, rodeado de pessoas de chapéu e casaco.',
      caption: 'Preparativos de um teste com trenó-foguete, o tipo de experiência da Força Aérea em que nasceu a lei de Murphy.'
    },
    ru: {
      alt: 'Чёрно-белая фотография: испытатель в шлеме сидит на ракетных санях, вокруг собрались люди в шляпах и куртках.',
      caption: 'Подготовка к испытанию ракетных саней, как раз такого эксперимента ВВС, в ходе которого родился закон Мёрфи.'
    },
    zh: {
      alt: '黑白照片：一名戴头盔的受试者坐在火箭滑车上，戴帽子、穿夹克的人围在周围。',
      caption: '火箭滑车试验的准备工作。墨菲定律正是诞生于这类空军试验。'
    }
  }
};
