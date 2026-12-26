import stylistic from '@stylistic/eslint-plugin';

export default [
    {
        ignores: [
            '*',
            '!src',
            'src/img/**',
            'src/css/**',
            'src/config/**',
            'src/shaders/**',
            'src/tiled/**'
        ]
    },
    {
        ...stylistic.configs.customize({
            indent: 4,
            quotes: 'single',
            semi: true,
            commaDangle: 'never',
            braceStyle: '1tbs',
            arrowParens: false,
            jsx: false
        }),
        files: ['src/**/*.{js,mjs,cjs}']
    },
    {
        files: ['src/**/*.{js,mjs,cjs}'],
        languageOptions: {
            ecmaVersion: 'latest',
            sourceType: 'module'
        },
        rules: {
            // Match Prettier settings from previous .prettierrc
            '@stylistic/arrow-parens': ['error', 'as-needed'],
            '@stylistic/quotes': ['error', 'single', { avoidEscape: true, allowTemplateLiterals: 'always' }],
            '@stylistic/quote-props': ['error', 'as-needed'],
            '@stylistic/max-len': ['error', { code: 400 }],
            '@stylistic/no-multiple-empty-lines': ['error', { max: 2, maxBOF: 0, maxEOF: 0 }],
            '@stylistic/multiline-ternary': 'off',
            '@stylistic/space-unary-ops': 'off',
            '@stylistic/list-style': ['error', {
                overrides: {
                    CallExpression: 'off',
                    NewExpression: 'off'
                }
            }],
            '@stylistic/indent': ['error', 4, {
                SwitchCase: 1,
                ignoredNodes: [
                    'CallExpression > ArrowFunctionExpression > BlockStatement'
                ]
            }],
            '@stylistic/space-before-function-paren': ['error', {
                anonymous: 'never',
                named: 'never',
                asyncArrow: 'always'
            }],
            '@stylistic/operator-linebreak': ['error', 'before', {
                overrides: {
                    '?': 'ignore',
                    ':': 'ignore',
                    '=': 'after'
                }
            }],
            '@stylistic/spaced-comment': 'off',
            '@stylistic/no-mixed-operators': 'off',

            // Custom rule: no space after if, while, for, switch
            '@stylistic/keyword-spacing': ['error', {
                before: true,
                after: true,
                overrides: {
                    if: { after: false },
                    while: { after: false },
                    for: { after: false },
                    switch: { after: false }
                }
            }]
        }
    }
];
