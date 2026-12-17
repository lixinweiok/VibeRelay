/**
 * 单文件可执行文件（Node SEA）的入口。
 *
 * 必须先跑 bootstrap（同步自解压 + 解析补丁），再求值应用本体，
 * 因为 src/index.ts 有顶层 await 会在模块求值时立刻起服务。
 * esbuild 会把下面这个动态 import 内联进同一个 chunk，
 * 于是「先引导、后运行」的顺序在单文件里依然成立，同时保持懒加载。
 */

import "./bootstrap.mjs";

await import("../src/cli.ts");
