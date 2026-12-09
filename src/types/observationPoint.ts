export interface ObservationPoint {
  id: number
  name: string
  description: string
  description_en?: string
  image_url: string
  video_url: string
  latitude: number | null
  longitude: number | null
  likes: number
  is_mine?: number
  liked?: number
}
