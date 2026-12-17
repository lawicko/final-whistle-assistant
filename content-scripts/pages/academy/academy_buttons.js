import { addCSS, version } from '../../core/utils.js';

export function processAcademyButtons() {
    console.info(`${version} Processing academy buttons...`);

    addCSS(
        `div > button.btn-danger {
        margin-left: 50px !important;
    }`,
        "final-whistle-academy-buttons"
    );
}
