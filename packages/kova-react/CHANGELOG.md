# Changelog

## [1.8.0](https://github.com/115jon/kova/compare/kova-react-v1.7.0...kova-react-v1.8.0) (2026-12-18)


### Features

* **kova-react:** ✨ let kova decide which replaced session to revoke ([5c561e2](https://github.com/115jon/kova/commit/5c561e20cb1ff1fdb3a89a76008dfc05f15e994e))

## [1.7.0](https://github.com/115jon/kova/compare/kova-react-v1.6.0...kova-react-v1.7.0) (2026-12-18)


### Features

* **sdk:** ✨ end the replaced account's session on account switch ([c266394](https://github.com/115jon/kova/commit/c266394c1decf551b4149c59f1b017eb36118ef8))


### Bug Fixes

* **sdk:** 🐛 clear the user button's busy state when sign-out fails ([2222206](https://github.com/115jon/kova/commit/2222206c9c6ab12a6cea7385567459d9ad2cb80d))
* **sdk:** 🐛 revoke a replaced token only when the account changes ([ed98370](https://github.com/115jon/kova/commit/ed98370559c58cd2f877e19e6eb4bd81ec97ebaa))

## [1.6.0](https://github.com/115jon/kova/compare/kova-react-v1.5.0...kova-react-v1.6.0) (2026-12-17)


### Features

* **sdk:** ✨ add lazy entries for sign-in, sign-up and user-security ([6d1b0cc](https://github.com/115jon/kova/commit/6d1b0cc69fd705feca6b355806125c3da757066d))

## [1.5.0](https://github.com/115jon/kova/compare/kova-react-v1.4.0...kova-react-v1.5.0) (2026-12-16)


### Features

* **sdk:** ✨ export useKovaBaseStyles for custom data-ra markup ([d69145d](https://github.com/115jon/kova/commit/d69145d59ccd4dfb7149e2a13bfb7ac15fdeee7a))


### Performance Improvements

* **sdk:** ⚡️ inject component styles only when a component renders ([c08ddab](https://github.com/115jon/kova/commit/c08ddab73f4629fde886c401b21a3b1387655fbd))

## [1.4.0](https://github.com/115jon/kova/compare/kova-react-v1.3.0...kova-react-v1.4.0) (2026-12-16)


### Features

* **sdk:** ✨ let apps own token storage and auth attempts ([983913b](https://github.com/115jon/kova/commit/983913bf580355592511da5d7deedb39e53156d3))
* **sdk:** ✨ offer kova consent and keep sign-out to the app ([713e3cf](https://github.com/115jon/kova/commit/713e3cf2f9dc40356a98a51a70aecf3f22979acb))
* **sdk:** ✨ replace spinners with progress bars and default to archivo ([e1285b9](https://github.com/115jon/kova/commit/e1285b979210800c2c51bb54347944d0a04c3428))


### Bug Fixes

* **sdk:** 🐛 report failed code exchanges and announce sign-up links ([2d07d56](https://github.com/115jon/kova/commit/2d07d56f8eb638da581c091d48d87cb4636f292e))
* **sdk:** 🐛 show the security panel's pending state without a spinner ([17e5fb6](https://github.com/115jon/kova/commit/17e5fb65dfa16b97fb84e8e79e164ea3f8dbf78b))

## [1.3.0](https://github.com/115jon/kova/compare/kova-react-v1.2.0...kova-react-v1.3.0) (2026-11-05)


### Features

* **sdk:** ✨ add a security panel and an in-app browser notice ([ece258a](https://github.com/115jon/kova/commit/ece258a5b33570e42854751c2e08f8b276dfa239))
* **sdk:** ✨ default to https://auth.115jon.com ([72e1840](https://github.com/115jon/kova/commit/72e18409dca30ea2b252b1a87cdaf2e276565582))


### Bug Fixes

* **sdk:** 🐛 stop sign-out from minting a fresh app token ([8c8e0d7](https://github.com/115jon/kova/commit/8c8e0d78badf2853b329535fbeaed4c57a8060d3))

## [1.2.0](https://github.com/115jon/kova/compare/kova-react-v1.1.0...kova-react-v1.2.0) (2026-10-22)


### Features

* **sdk:** ✨ add releaseDeviceRequest for switching accounts ([59c4a0f](https://github.com/115jon/kova/commit/59c4a0f1cdf12292fc353c87a7fa67ba95755500))

## [1.1.0](https://github.com/115jon/kova/compare/kova-react-v1.0.0...kova-react-v1.1.0) (2026-10-22)


### Features

* **sdk:** ✨ approve device sign-ins from the app's own site ([7c80296](https://github.com/115jon/kova/commit/7c8029677c899ffe5412a2efc67c1f435dde32a3))

## [1.0.0](https://github.com/115jon/kova/compare/kova-react-v0.1.1...kova-react-v1.0.0) (2026-10-22)


### ⚠ BREAKING CHANGES

* **sdk:** Requires a Kova Auth server on better-auth 1.7. The SDK now depends on better-auth ~1.7.12. PluginConfig.genericOAuth no longer adds a client plugin; custom OIDC providers sign in with signIn.social({ provider }).

### Features

* **auth:** ✨ ask which account to continue as instead of redirecting ([085bcb3](https://github.com/115jon/kova/commit/085bcb321d8f9482a12206c7ba1c3aa9143e68e9))
* **auth:** ✨ snapshot the live october kova deploy ([a96e9af](https://github.com/115jon/kova/commit/a96e9af548f26fd47ac5062eee927e6bc72913b0))
* **sdk:** ✨ add startDeviceSignIn for code-based sign-in ([fc159ec](https://github.com/115jon/kova/commit/fc159ec28b323a2654b3035a420c395ddca556d9))
* **sdk:** ✨ let hosts hand app branding to the sign-in card ([7ceb90b](https://github.com/115jon/kova/commit/7ceb90b644e5f35120cc0a33c86b8c019e313a11))
* **sdk:** ✨ only accept sign-ins this browser started ([33f2b03](https://github.com/115jon/kova/commit/33f2b0398d927ff7103996678c30c23d74430782))
* **sdk:** ✨ restyle the sign-in card in the clear ink look ([568cdcf](https://github.com/115jon/kova/commit/568cdcf05162a20a8fc6e86c04a9ae1b9e17e002))


### Bug Fixes

* **auth:** 🐛 keep app session tokens inside their app ([873bd60](https://github.com/115jon/kova/commit/873bd6042fb2f66cebf4c8a9e075a6e933523757))
* **sdk:** 🐛 accept the opaque publishable keys kova issues ([ee68fcf](https://github.com/115jon/kova/commit/ee68fcf95558f899f4c0359ddf9e4ce410f32a08))
* **sdk:** 🐛 show sign-in errors and finish sign-up from the email ([61310d1](https://github.com/115jon/kova/commit/61310d1693027154babd2c162f40c5c2cfb29afb))
* **security:** 🔒 pin better-auth 1.6.33 and harden hosted auth ([8ba02bd](https://github.com/115jon/kova/commit/8ba02bde070895e52c3d5d1e7f9521cb52093f14))
