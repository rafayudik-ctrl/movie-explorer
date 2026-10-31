/** Display labels only; genre identifiers remain the canonical English names. */
export const GENRE_LABELS_PT_BR = Object.freeze({
  Action: 'Ação',
  Adventure: 'Aventura',
  Animation: 'Animação',
  Biography: 'Biografia',
  Comedy: 'Comédia',
  Crime: 'Crime',
  Documentary: 'Documentário',
  Drama: 'Drama',
  Family: 'Família',
  Fantasy: 'Fantasia',
  'Film-Noir': 'Film noir',
  'Game-Show': 'Programa de jogos',
  History: 'História',
  Horror: 'Terror',
  Music: 'Música',
  Musical: 'Musical',
  Mystery: 'Mistério',
  News: 'Notícias',
  'Reality-TV': 'Reality show',
  Romance: 'Romance',
  'Sci-Fi': 'Ficção científica',
  Short: 'Curta-metragem',
  Sport: 'Esporte',
  'Talk-Show': 'Programa de entrevistas',
  Thriller: 'Suspense',
  War: 'Guerra',
  Western: 'Faroeste',
});

export function getGenreLabelPtBr(genre) {
  return GENRE_LABELS_PT_BR[genre] ?? genre;
}
