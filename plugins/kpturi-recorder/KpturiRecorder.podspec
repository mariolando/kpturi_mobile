Pod::Spec.new do |s|
  s.name = 'KpturiRecorder'
  s.version = '0.1.0'
  s.summary = 'Native background recorder for KPTURI Assistente'
  s.license = 'Proprietary'
  s.homepage = 'https://kpturi.com.br'
  s.author = 'KPTURI'
  s.source = { :git => 'https://kpturi.com.br', :tag => s.version.to_s }
  s.source_files = 'ios/Plugin/**/*.{swift,h,m}'
  s.ios.deployment_target = '15.0'
  s.dependency 'Capacitor'
  s.swift_version = '5.9'
end
