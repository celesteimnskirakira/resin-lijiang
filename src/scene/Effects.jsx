import { Bloom, BrightnessContrast, DepthOfField, EffectComposer, HueSaturation, ToneMapping, Vignette } from '@react-three/postprocessing'
import { ToneMappingMode } from 'postprocessing'
import { VolumetricMist } from './VolumetricMist'

// 轻泛光、淡暗角、Neutral 色调映射；高画质加景深做微缩感；最后按场景预设调饱和度/亮度/对比
export function Effects({ quality, dof, grade, preset, mist }) {
  const m = preset.mist
  return (
    <EffectComposer multisampling={quality.multisampling} enableNormalPass={false}>
      <VolumetricMist amount={mist} low={m.low * Math.min(1, mist * 2 + 0.3)} sunColor={preset.sun.color} sunIntensity={m.sun} sky={m.sky} ground={m.ground} forward={m.forward} sigma={m.sigma} />
      {quality.dof && dof > 0.01 ? (
        <DepthOfField target={[0.4, 0.1, 0.6]} focusRange={5.2} bokehScale={dof * 6.5} resolutionScale={0.6} />
      ) : (
        <></>
      )}
      <Bloom mipmapBlur intensity={0.22} luminanceThreshold={1.85} luminanceSmoothing={0.2} />
      <Vignette offset={0.36} darkness={0.2} />
      <ToneMapping mode={ToneMappingMode.NEUTRAL} />
      <HueSaturation saturation={grade.saturation} />
      <BrightnessContrast brightness={grade.brightness} contrast={grade.contrast} />
    </EffectComposer>
  )
}
