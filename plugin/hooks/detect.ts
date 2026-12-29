// Test framework-lərinin tanınması. Saf funksiya: fayl sisteminə yalnız Probe vasitəsilə baxır.
//
// Təhlükəsizlik:
// - yalnız sabit, repo-nisbi fayl adlarına baxılır, heç nə icra olunmur və yazılmır;
// - əmrlər faylların məzmunundan götürülmür, bu fayldakı sabit şablonlardır: pom.xml və ya
//   package.json-da yazılmış mətn modelin işə salacağı əmrə düşə bilməz (prompt injection);
// - faylların məzmunu nəticəyə daxil edilmir, yalnız nə tapıldığı və harada tapıldığı (evidence).

export type Probe = {
  /** Repo kökünə nisbətən yol mövcuddurmu (fayl və ya qovluq). */
  exists(rel: string): Promise<boolean>
  /** Faylın mətni; yoxdursa, çox böyükdürsə və ya oxunmursa undefined. */
  read(rel: string): Promise<string | undefined>
}

export type FrameworkId = 'gauge-maven' | 'gauge' | 'maven' | 'gradle' | 'npm' | 'pytest'

export type Framework = {
  id: FrameworkId
  /** Nəyə əsasən tanındı: fayl adları və tapılan asılılıqlar. */
  evidence: string[]
  /** Bütün testləri işə salan əmr (sabit şablon). */
  command: string
  /** Filtr şablonları: <...> yer tutucuları istifadəçinin verdiyi dəyərlə əvəz olunur. */
  filters: Record<string, string>
  /** Nəticə hesabatlarının yerləşdiyi yerlər (repo-nisbi). */
  reports: string[]
}

export type Detection = {
  frameworks: Framework[]
  selenium: { detected: boolean; evidence: string[] }
  notes: string[]
}

const has = (text: string | undefined, re: RegExp) => text !== undefined && re.test(text)

const GAUGE_LANGUAGES = new Set(['java', 'js', 'ts', 'python', 'csharp', 'ruby', 'dotnet'])

/** XML-də <artifactId>name</artifactId> (boşluqlara dözümlü). */
const artifact = (name: string) => new RegExp(`<artifactId>\\s*${name}\\s*</artifactId>`, 'i')

function parseJson(text: string | undefined): Record<string, unknown> | undefined {
  if (text === undefined) return undefined
  try {
    const value: unknown = JSON.parse(text)
    return typeof value === 'object' && value !== null && !Array.isArray(value)
      ? (value as Record<string, unknown>)
      : undefined
  } catch {
    return undefined
  }
}

const keysOf = (value: unknown): string[] =>
  typeof value === 'object' && value !== null ? Object.keys(value) : []

/** Şablonlarımızın -D ilə verdiyi gauge-maven-plugin parametrləri. */
const GAUGE_FILTER_PARAMS = ['specsDir', 'tags'] as const
type GaugeFilterParam = (typeof GAUGE_FILTER_PARAMS)[number]

/**
 * gauge-maven-plugin-in plugin səviyyəsindəki <configuration>-da sabit yazılmış parametrlər.
 * Maven-də açıq konfiqurasiya -D-dən üstündür: belə parametri komanda sətrindən dəyişmək olmur
 * (e2e 2026-12-23: -DspecsDir=<spec> verildi, pom-dakı bütün spec-lər işə düşdü).
 * Sabit deyil: konfiqurasiyada yoxdur və ya dəyər eyniadlı property-dir (`${specsDir}`).
 * <execution> konfiqurasiyası CLI-dən çağırılan gauge:execute-ə aid deyil. Dəyərlər qaytarılmır.
 */
function fixedGaugeParams(pom: string): GaugeFilterParam[] {
  const xml = pom.replace(/<!--[\s\S]*?-->/g, '')
  const fixed = new Set<GaugeFilterParam>()
  for (const [block] of xml.matchAll(/<plugin>(?:(?!<\/plugin>)[\s\S])*<\/plugin>/g)) {
    if (!artifact('gauge-maven-plugin').test(block)) continue
    const pluginLevel = block.replace(/<executions>[\s\S]*?<\/executions>/g, '')
    // Teqlərdə Maven-in combine.self / combine.children atributları ola bilər
    const configuration = /<configuration(?:\s[^>]*)?>([\s\S]*?)<\/configuration>/.exec(pluginLevel)?.[1] ?? ''
    for (const param of GAUGE_FILTER_PARAMS) {
      const value = new RegExp(`<${param}(?:\\s[^>]*?)?/>|<${param}(?:\\s[^>]*)?>([\\s\\S]*?)</${param}>`).exec(configuration)
      if (value !== null && value[1]?.trim() !== `\${${param}}`) fixed.add(param)
    }
  }
  return [...fixed]
}

export async function detect(probe: Probe): Promise<Detection> {
  const frameworks: Framework[] = []
  const seleniumEvidence: string[] = []
  const notes: string[] = []

  const [pom, gradle, gradleKts, manifest, pkg, pyproject, requirements] = await Promise.all([
    probe.read('pom.xml'),
    probe.read('build.gradle'),
    probe.read('build.gradle.kts'),
    probe.read('manifest.json'),
    probe.read('package.json'),
    probe.read('pyproject.toml'),
    probe.read('requirements.txt'),
  ])
  const [hasSpecs, hasPytestIni, hasConftest, hasGradlew] = await Promise.all([
    probe.exists('specs'),
    probe.exists('pytest.ini'),
    probe.exists('conftest.py'),
    probe.exists('gradlew'),
  ])

  // --- Gauge ---
  const gaugeManifest = parseJson(manifest)
  const isGauge = gaugeManifest !== undefined && typeof gaugeManifest['Language'] === 'string'
  // Faylın dəyəri nəticəyə yalnız məlum siyahıdan biri olanda yazılır: əks halda modelə
  // repo-dakı istənilən mətn çatardı (prompt injection)
  const rawLanguage = isGauge ? String(gaugeManifest['Language']).toLowerCase() : undefined
  const gaugeLanguage = rawLanguage !== undefined && GAUGE_LANGUAGES.has(rawLanguage) ? rawLanguage : 'naməlum'
  const gaugeMavenPlugin = has(pom, artifact('gauge-maven-plugin'))
  const gaugeReports = ['reports/html-report/index.html', 'reports/xml-report/result.xml', 'logs/gauge.log']

  if (gaugeMavenPlugin) {
    const fixed = fixedGaugeParams(pom ?? '')
    const specsFixed = fixed.includes('specsDir')
    const tagsFixed = fixed.includes('tags')
    frameworks.push({
      id: 'gauge-maven',
      evidence: ['pom.xml: gauge-maven-plugin', ...(isGauge ? [`manifest.json: Language=${gaugeLanguage}`] : []),
        ...(hasSpecs ? ['specs/'] : []), ...fixed.map(p => `pom.xml: gauge-maven-plugin <${p}> sabitdir`)],
      // gauge:execute təkbaşına compile etmir: step-lər və locator-lar target/test-classes-dən oxunur
      command: 'mvn test-compile gauge:execute -DspecsDir=specs',
      filters: {
        ...(tagsFixed ? {} : { tag: 'mvn test-compile gauge:execute -DspecsDir=specs -Dtags="<tag>"' }),
        ...(specsFixed ? {} : { spec: 'mvn test-compile gauge:execute -DspecsDir=<spec faylı, məs. specs/login.spec>' }),
      },
      reports: gaugeReports,
    })
    if (specsFixed) {
      notes.push('pom.xml-də gauge-maven-plugin <specsDir> sabit yazılıb: -DspecsDir nəzərə alınmır, hər işə ' +
        'salma pom-dakı qovluğun bütün spec-lərini işlədir. Tək spec seçmək olmur. ' +
        (tagsFixed ? '' : 'Ssenarini tag ilə filtr et (tag şablonu) və ya ') +
        'istifadəçiyə pom-da dəyəri ${specsDir} property-si etməyi təklif et. Bunu planda, işə salmadan əvvəl de.')
    }
    if (tagsFixed) {
      notes.push('pom.xml-də gauge-maven-plugin <tags> sabit yazılıb: -Dtags nəzərə alınmır, tag ilə filtr ' +
        'etmək olmur. İstifadəçiyə pom-da dəyəri ${tags} property-si etməyi təklif et. Bunu planda, işə ' +
        'salmadan əvvəl de.')
    }
  } else if (isGauge) {
    frameworks.push({
      id: 'gauge',
      evidence: [`manifest.json: Language=${gaugeLanguage}`, ...(hasSpecs ? ['specs/'] : [])],
      command: 'gauge run specs',
      filters: {
        tag: 'gauge run --tags "<tag>" specs',
        spec: 'gauge run <spec faylı, məs. specs/login.spec>',
        scenario: 'gauge run <spec faylı>:<sətir nömrəsi>',
        failed: 'gauge run --failed',
      },
      reports: gaugeReports,
    })
  }

  // --- Maven (JUnit / TestNG / surefire) ---
  if (pom !== undefined) {
    const evidence = ['pom.xml']
    const testng = has(pom, artifact('testng'))
    const junit = has(pom, artifact('junit(-jupiter[\\w-]*)?'))
    if (testng) evidence.push('pom.xml: testng')
    if (junit) evidence.push('pom.xml: junit')
    if (testng || junit || !gaugeMavenPlugin) {
      frameworks.push({
        id: 'maven',
        evidence,
        command: 'mvn test',
        filters: {
          class: 'mvn test -Dtest=<TestClass>',
          method: 'mvn test -Dtest=<TestClass>#<method>',
          ...(testng ? { group: 'mvn test -Dgroups=<group>' } : {}),
        },
        reports: ['target/surefire-reports/'],
      })
    }
  }

  // --- Gradle ---
  const gradleText = gradle ?? gradleKts
  if (gradleText !== undefined) {
    frameworks.push({
      id: 'gradle',
      evidence: [gradle !== undefined ? 'build.gradle' : 'build.gradle.kts', ...(hasGradlew ? ['gradlew'] : [])],
      command: hasGradlew ? './gradlew test' : 'gradle test',
      filters: { tests: `${hasGradlew ? './gradlew' : 'gradle'} test --tests "<pattern>"` },
      reports: ['build/test-results/test/', 'build/reports/tests/test/index.html'],
    })
    if (hasGradlew) notes.push('Windows-da gradle wrapper: gradlew.bat test')
  }

  // --- npm ---
  const pkgJson = parseJson(pkg)
  const scripts = pkgJson?.['scripts']
  const hasTestScript = typeof scripts === 'object' && scripts !== null && 'test' in scripts
  if (hasTestScript) {
    frameworks.push({
      id: 'npm',
      evidence: ['package.json: scripts.test'],
      command: 'npm test',
      filters: { args: 'npm test -- <framework-in öz arqumentləri>' },
      reports: [],
    })
  }

  // --- pytest ---
  const pytestSignals = [
    ...(hasPytestIni ? ['pytest.ini'] : []),
    ...(has(pyproject, /^\s*\[tool\.pytest/m) ? ['pyproject.toml: [tool.pytest]'] : []),
    ...(hasConftest ? ['conftest.py'] : []),
    ...(has(requirements, /^\s*pytest\b/im) ? ['requirements.txt: pytest'] : []),
  ]
  if (pytestSignals.length > 0) {
    frameworks.push({
      id: 'pytest',
      evidence: pytestSignals,
      command: 'python -m pytest -q',
      filters: { keyword: 'python -m pytest -q -k "<ifadə>"', file: 'python -m pytest -q <test faylı>' },
      reports: [],
    })
  }

  // --- Selenium (UI testləri) ---
  if (has(pom, /<artifactId>\s*selenium[\w-]*\s*<\/artifactId>/i)) seleniumEvidence.push('pom.xml: selenium')
  if (has(gradleText, /org\.seleniumhq\.selenium/)) seleniumEvidence.push('build.gradle: selenium')
  const deps = [...keysOf(pkgJson?.['dependencies']), ...keysOf(pkgJson?.['devDependencies'])]
  if (deps.includes('selenium-webdriver')) seleniumEvidence.push('package.json: selenium-webdriver')
  if (has(requirements, /^\s*selenium\b/im)) seleniumEvidence.push('requirements.txt: selenium')

  if (seleniumEvidence.length > 0) {
    notes.push('UI (Selenium) testləri brauzer açır və uzun çəkir. Headless rejim və brauzer layihənin öz ' +
      'parametrləri ilə seçilir (README, pom profilləri, env/*.properties); parametr uydurmayın.')
  }
  if (frameworks.length === 0) {
    notes.push('Test framework-ü tanınmadı: istifadəçidən test əmrini soruşun.')
  }
  return { frameworks, selenium: { detected: seleniumEvidence.length > 0, evidence: seleniumEvidence }, notes }
}
