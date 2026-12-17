#!/usr/bin/env ruby
# 修复 RN 0.85 在非 ASCII 路径（如中文目录）下 pod install 失败：
# URI::File.build 要求 RFC 3986 ASCII 路径组件，中文路径会抛
# "bad component(expected absolute path component)"。
# 把 react-native 里两处本地 tar 包 URI 生成改为先 percent-encode 路径：
#   - scripts/cocoapods/rncore.rb（React-Core-prebuilt）
#   - scripts/cocoapods/rndependencies.rb（ReactNativeDependencies）
# 参考: facebook/react-native#56878 / expo/expo#45779（expo 侧已修，RN 侧未修）

files = [
  "node_modules/react-native/scripts/cocoapods/rncore.rb",
  "node_modules/react-native/scripts/cocoapods/rndependencies.rb",
]

files.each do |rel|
  target = File.join(__dir__, "..", rel)
  abort "找不到 #{target}，请先执行 pnpm install" unless File.exist?(target)

  content = File.read(target)
  old = "URI::File.build(path: destinationDebug)"
  patched = "URI::File.build(path: URI::DEFAULT_PARSER.escape(destinationDebug))"

  if content.include?(patched)
    puts "#{rel} 已打过补丁，跳过"
  elsif content.include?(old)
    count = content.scan(old).size
    File.write(target, content.gsub(old, patched))
    puts "已修补 #{rel}：#{count} 处 URI::File.build 增加 percent-encode"
  else
    abort "#{rel} 内容与预期不符，请检查 react-native 版本是否仍是 0.85.x"
  end
end
