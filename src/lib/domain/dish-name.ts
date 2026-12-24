/** "Quinoa Salad (Large)" and "Quinoa Salad" are one dish to a hungry person. Used by the server and the browser. */
export const baseName = (name: string) => name.replace(/ \((Combo|Large|Regular|Special)\)$/, "");
