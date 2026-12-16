#version 300 es
precision mediump float;

const vec3 DUNGEON_TINT = vec3(0.45, 0.68, 0.63);

in vec2 vTextureCoord;
out vec4 fragColor;
uniform sampler2D uTexture;

uniform sampler2D uLightPointTexture;
uniform float uLocalLightStrength;

uniform highp vec4 uInputSize;
uniform highp vec4 uOutputFrame;
uniform highp vec4 uOutputTexture;

vec4 applyLocalLight(vec4 globalLight, vec4 originalColor, float localLightStrength) {
    vec2 screenUv = (vTextureCoord * uInputSize.xy + uOutputFrame.xy) / uOutputTexture.xy;
    vec4 localLight = texture(uLightPointTexture, screenUv);
    vec3 localLightSrc = localLight.rgb / max(localLight.a, 0.001);
    float localLightBrightness = max(localLightSrc.r, max(localLightSrc.g, localLightSrc.b));
    vec3 localLightNormalized = localLightSrc / max(localLightBrightness, 0.001);
    vec3 tintedOriginalColor = originalColor.rgb * mix(vec3(1.0), localLightNormalized, 0.5);
    tintedOriginalColor *= dot(originalColor.rgb, vec3(0.2126, 0.7152, 0.0722)) / max(dot(tintedOriginalColor, vec3(0.2126, 0.7152, 0.0722)), 0.001);
    tintedOriginalColor = clamp(tintedOriginalColor, 0.0, 1.0);
    float k = clamp(localLight.a * localLightBrightness * localLightStrength, 0.0, 1.0);
    return vec4(mix(globalLight.rgb, tintedOriginalColor, k), globalLight.a);
}

vec4 dungeonColor(vec4 color) {
    float luma = dot(color.rgb, vec3(0.2126, 0.7152, 0.0722));
    vec3 desaturated = mix(color.rgb, vec3(luma), 0.35);

    vec3 tinted = desaturated * DUNGEON_TINT;
    return vec4(tinted / (2.2 + tinted), color.a);
}


void main(void) {
    vec4 original = texture(uTexture, vTextureCoord);

    vec4 dungeonLight = dungeonColor(original);
    dungeonLight = applyLocalLight(dungeonLight, original, uLocalLightStrength);

    fragColor = dungeonLight;
}