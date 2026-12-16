# MDX Editor plugin

## Releases

`.github/workflows/publish.yml` builds every same-repository pull request and publishes a unique prerelease to the `canary` npm dist-tag. Pushes to `main` or `master` publish the next patch version to `latest` and create a matching Git tag. Fork pull requests do not publish.

Publishing uses npm Trusted Publishing (OIDC) for `paulislava/mdx-editor` and workflow `publish.yml`; no npm token is stored in GitHub. Build dependencies run on Node 20, while publishing runs on Node 24 with a current npm CLI.

## Демостраница редактора MDX

Страница открывает визуальный редактор с синтетическими каталогами «Справочный
центр» и «Журнал продукта». В предпросмотре видно содержимое связанных фрагментов
и диагностику. Кнопка «Исправить» меняет значение `tone="info"` на `tone="accent"`.
Настройка номера PR включает дополнительный локальный компонент выбранного
каталога. Страница сохраняет номер отдельно для каждого сервиса в браузере.

Используйте Node 20. Пока frontend-пакет отсутствует в npm, соберите
[закреплённый публичный коммит frontend-пакета](.github/workflows/demo.yml)
командами `npm ci`, `npm run build` и `npm pack --pack-destination <каталог>`.
В корне этого репозитория выполните:

```sh
RUNNER_TEMP=<каталог> node .github/scripts/install-demo-dependencies.mjs
npm ci --prefix demo --legacy-peer-deps
npm run build --prefix demo
node demo/check-build.mjs build-demo
```

Для локального запуска раздайте `build-demo` статическим HTTP-сервером.
[Демостраница](https://paulislava.github.io/mdx-editor/) берёт файлы из ветки
`gh-pages`. По команде «СИНК» обновляются исходники, затем в `gh-pages`
публикуется проверенная статическая сборка. Workflow
[Public MDX editor](.github/workflows/demo.yml) проверяет исходники и сборку.
При синхронизации сохраняйте `demo/` и этот workflow.
При изменении контракта frontend-пакета обновите pin публичного коммита в
workflow, затем повторите тесты и сборку.
