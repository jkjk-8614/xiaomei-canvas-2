fn main() {
  println!("cargo:rerun-if-changed=icons");
  println!("cargo:rustc-check-cfg=cfg(webview_probe)");
  tauri_build::build()
}
