# 📺 ATV Links Generator

PWA pour générer des APKs lanceurs personnalisés pour **Android TV**.

## 🚀 Déploiement sur Vercel (gratuit)

### 1. Cloner et préparer le template APK

```bash
git clone https://github.com/TON_USER/atv-links-generator
cd atv-links-generator
npm install
```

### 2. Préparer le template APK de base

Copiez votre APK de base (extrait avec APKTool) dans `template/apk_base/` :

```
template/
  apk_base/
    AndroidManifest.xml
    res/
      values/strings.xml
      drawable/ic_banner.png
      mipmap-*/ic_launcher.png
    smali/
      atv/links/Apk.smali
      ApkToUrl.smali
      Url.smali
```

### 3. Déployer sur Vercel

```bash
npm i -g vercel
vercel --prod
```

Ou connectez votre repo GitHub à [vercel.com](https://vercel.com) → déploiement automatique.

---

## ⚙️ Fonctionnalités

| Mode | Description |
|------|-------------|
| **URL** | Lance directement une URL / Intent Android |
| **APK** | Lance une app installée par son package name |
| **APK→URL** | Essaie l'app, sinon ouvre l'URL (fallback) |

### Paramètres configurables
- **Nom de l'app** — affiché sur l'écran d'accueil TV
- **URL cible** — lien web ou intent Android
- **Package APK** — ex: `com.google.android.youtube.tv`
- **Bannière** — image 320×180px affichée sur l'écran d'accueil TV
- **Version** — nom de version libre

---

## 📲 Installation de l'APK sur Android TV

1. Téléchargez l'APK généré
2. Copiez-le sur une clé USB (ou utilisez l'app **Downloader**)
3. Activez **Sources inconnues** dans Paramètres > Sécurité
4. Installez l'APK → le raccourci apparaît sur l'écran d'accueil Leanback

---

## 🏗️ Architecture technique

```
atv-links-generator/
├── api/
│   └── generate.js        # Vercel Serverless Function
├── public/
│   ├── index.html         # PWA frontend
│   ├── manifest.json      # PWA manifest
│   └── sw.js              # Service Worker
├── template/
│   └── apk_base/          # Template APK extrait (APKTool)
├── package.json
└── vercel.json
```

### Comment ça marche ?
1. L'utilisateur remplit le formulaire dans la PWA
2. La PWA envoie les params à `/api/generate` (POST JSON)
3. La serverless function charge le template APK (zip)
4. Elle remplace `strings.xml` et la bannière
5. Elle retourne le nouvel APK à télécharger

---

## 🔮 Roadmap

- [ ] Installation via ADB over WiFi
- [ ] Icône launcher personnalisée
- [ ] Génération par lot (plusieurs APKs)
- [ ] QR code pour installation facile
- [ ] Support APK signé (release)

---

## 📄 Licence

MIT
