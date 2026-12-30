const config = {
  plugins: {
    "@tailwindcss/postcss": {},
    // « Taille du texte » du hub : voir le fichier.
    [new URL("./hub/taille-du-texte.cjs", import.meta.url).pathname]: {},
  },
};

export default config;
