---
locale: fr
slug: murphys-laws-about-technology
source_file: murphys-laws-about-technology.md
source_hash: 9304bb9f71942550b82554567ba0931e118884d78c2f9ba22638e7f7424ac1ad
source_version: 1.0.0
translated_by: translation service
reviewed_by: babelcraft
reviewed_on: 2026-12-03
native_reviewed_by: Barthélemy
native_reviewed_on: 2026-12-03
title: Les lois de Murphy en technologie
description: Les lois de Murphy appliquées à la technologie, aux logiciels et aux systèmes.
---

# Les lois de Murphy en technologie

La technologie offre davantage de cachettes à la Loi de Murphy. Une panne peut prendre naissance dans le code, la configuration, les dépendances, le matériel, le réseau, les droits d'accès ou la documentation.

## Les pépins qui reviennent en technologie

- L'environnement où tout fonctionne en local n'est pas celui où l'on déploie.
- Le défaut disparaît dès que quelqu'un regarde.
- La migration se passe bien jusqu'au moment où il faut revenir en arrière.

## Les lois que tout ingénieur finit par rencontrer

- **Loi de Hofstadter.** Les choses prennent toujours plus de temps qu'on ne le prévoit, même en tenant compte de la loi de Hofstadter. C'est la réplique de rigueur face à une estimation optimiste.
- **Règle des quatre-vingt-dix pour cent.** Les 90 premiers pour cent du code prennent les 90 premiers pour cent du temps. Les 10 pour cent restants prennent les 90 autres pour cent. On attribue cette règle à Tom Cargill, des laboratoires Bell.
- **Loi de Brooks.** Ajouter du personnel à un projet logiciel en retard l'allonge encore. Il faut intégrer les nouvelles recrues, ce qui demande aussi plus de coordination.
- **Loi de Conway.** Les organisations conçoivent des systèmes qui reflètent leur propre structure de communication. Melvin Conway a décrit ce phénomène en 1968.

## Pourquoi la technologie tombe ainsi en panne

Les systèmes complexes lâchent à leurs points de jonction. Deux composants peuvent fonctionner séparément et mal interagir. Les écarts de configuration, les dépendances cachées et les procédures de reprise non testées se logent dans les interstices entre les équipes et les outils.

C'est aussi pour cela qu'on se sent visé. La partie que vous avez testée fonctionnait. Celle qui a lâché est celle que vous n'avez pas testée ou dont vous ignoriez l'existence.

## Concevoir en prévoyant l'inévitable

Les bons systèmes techniques intègrent la possibilité de pannes. Ils permettent de voir les erreurs, de revenir en arrière et de reprendre le fonctionnement normal. La Loi de Murphy sert ici de principe de fonctionnement.

- Testez la restauration aussi bien que la sauvegarde.
- Rendez les déploiements réversibles et entraînez-vous à revenir en arrière.
- Déclenchez aussi des alertes sur les symptômes que les utilisateurs subissent, au-delà des causes que vous aviez anticipées.
- Consignez l'hypothèse derrière chaque estimation pour que l'on puisse la remettre en question.

Le même raisonnement s'applique à la planification. Le [guide de gestion de projet](/murphys-law-project-management) montre comment prévoir un budget pour l'imprévu. Le [calculateur de la Loi de Sod](/calculator/sods-law) vous permet de voir comment l'urgence, la complexité et les compétences influent sur le risque de voir une tâche mal tourner.

## À découvrir aussi

- [Exemples en technologie](/examples/tech)
- [Lois de Murphy sur la technologie](/category/murphys-technology-laws)
- [Calculateur de la Loi de Sod](/calculator/sods-law)
