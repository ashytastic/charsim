
export type Json = string | number | boolean | null | { [key: string]: Json | undefined } | Json[]

export type Database = {
  // Allows to automatically instantiate createClient with right options
  // instead of createClient<Database, { PostgrestVersion: 'XX' }>(URL, KEY)
  __InternalSupabase: {
    PostgrestVersion: '17.2'
  }
  "public": {
          Tables: {
            "campaign_fate": {
                  Row: {
                    "campaign_id": string,"data": NonNullable<Json>,"updated_at": string
                  }
                  ComputedFields: never
                  Insert: {
                    "campaign_id": string,"data"?: NonNullable<Json>,"updated_at"?: string
                  }
                  Update: {
                    "campaign_id"?: string,"data"?: NonNullable<Json>,"updated_at"?: string
                  }
                  Relationships: [
                    {
      foreignKeyName: "campaign_fate_campaign_id_fkey"
      columns: ["campaign_id"]
isOneToOne: true
      referencedRelation: "campaigns"
      referencedColumns: ["id"]
    }
                  ]
                },"campaign_flow": {
                  Row: {
                    "campaign_id": string,"data": NonNullable<Json>,"updated_at": string
                  }
                  ComputedFields: never
                  Insert: {
                    "campaign_id": string,"data"?: NonNullable<Json>,"updated_at"?: string
                  }
                  Update: {
                    "campaign_id"?: string,"data"?: NonNullable<Json>,"updated_at"?: string
                  }
                  Relationships: [
                    {
      foreignKeyName: "campaign_flow_campaign_id_fkey"
      columns: ["campaign_id"]
isOneToOne: true
      referencedRelation: "campaigns"
      referencedColumns: ["id"]
    }
                  ]
                },"campaign_maps": {
                  Row: {
                    "bucket": string,"campaign_id": string,"created_at": string,"created_by": string,"fog": boolean,"grid": Json | null,"height": number,"id": string,"image": string,"name": string,"revealed": NonNullable<Json>,"shared": boolean,"tokens": NonNullable<Json>,"updated_at": string,"width": number
                  }
                  ComputedFields: never
                  Insert: {
                    "bucket": string,"campaign_id": string,"created_at"?: string,"created_by"?: string,"fog"?: boolean,"grid"?: Json | null,"height": number,"id"?: string,"image": string,"name": string,"revealed"?: NonNullable<Json>,"shared"?: boolean,"tokens"?: NonNullable<Json>,"updated_at"?: string,"width": number
                  }
                  Update: {
                    "bucket"?: string,"campaign_id"?: string,"created_at"?: string,"created_by"?: string,"fog"?: boolean,"grid"?: Json | null,"height"?: number,"id"?: string,"image"?: string,"name"?: string,"revealed"?: NonNullable<Json>,"shared"?: boolean,"tokens"?: NonNullable<Json>,"updated_at"?: string,"width"?: number
                  }
                  Relationships: [
                    {
      foreignKeyName: "campaign_maps_campaign_id_fkey"
      columns: ["campaign_id"]
isOneToOne: false
      referencedRelation: "campaigns"
      referencedColumns: ["id"]
    }
                  ]
                },"campaign_members": {
                  Row: {
                    "campaign_id": string,"joined_at": string,"revoked_at": string | null,"role": Database["public"]['Enums']["campaign_role"],"user_id": string
                  }
                  ComputedFields: never
                  Insert: {
                    "campaign_id": string,"joined_at"?: string,"revoked_at"?: string | null,"role"?: Database["public"]['Enums']["campaign_role"],"user_id": string
                  }
                  Update: {
                    "campaign_id"?: string,"joined_at"?: string,"revoked_at"?: string | null,"role"?: Database["public"]['Enums']["campaign_role"],"user_id"?: string
                  }
                  Relationships: [
                    {
      foreignKeyName: "campaign_members_campaign_id_fkey"
      columns: ["campaign_id"]
isOneToOne: false
      referencedRelation: "campaigns"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "campaign_members_user_id_fkey"
      columns: ["user_id"]
isOneToOne: false
      referencedRelation: "profiles"
      referencedColumns: ["id"]
    }
                  ]
                },"campaigns": {
                  Row: {
                    "archived_at": string | null,"created_at": string,"id": string,"name": string,"settings": NonNullable<Json>
                  }
                  ComputedFields: never
                  Insert: {
                    "archived_at"?: string | null,"created_at"?: string,"id"?: string,"name": string,"settings"?: NonNullable<Json>
                  }
                  Update: {
                    "archived_at"?: string | null,"created_at"?: string,"id"?: string,"name"?: string,"settings"?: NonNullable<Json>
                  }
                  Relationships: [
                    
                  ]
                },"character_effects": {
                  Row: {
                    "campaign_id": string,"character_id": string,"created_at": string,"created_by": string,"effect": NonNullable<Json>,"from_character_id": string | null,"from_name": string,"id": string
                  }
                  ComputedFields: never
                  Insert: {
                    "campaign_id": string,"character_id": string,"created_at"?: string,"created_by"?: string,"effect": NonNullable<Json>,"from_character_id"?: string | null,"from_name": string,"id"?: string
                  }
                  Update: {
                    "campaign_id"?: string,"character_id"?: string,"created_at"?: string,"created_by"?: string,"effect"?: NonNullable<Json>,"from_character_id"?: string | null,"from_name"?: string,"id"?: string
                  }
                  Relationships: [
                    {
      foreignKeyName: "character_effects_campaign_id_fkey"
      columns: ["campaign_id"]
isOneToOne: false
      referencedRelation: "campaigns"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "character_effects_character_id_fkey"
      columns: ["character_id"]
isOneToOne: false
      referencedRelation: "characters"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "character_effects_from_character_id_fkey"
      columns: ["from_character_id"]
isOneToOne: false
      referencedRelation: "characters"
      referencedColumns: ["id"]
    }
                  ]
                },"character_hp_events": {
                  Row: {
                    "campaign_id": string,"character_id": string,"created_at": string,"created_by": string,"event": NonNullable<Json>,"from_character_id": string | null,"from_name": string,"id": string
                  }
                  ComputedFields: never
                  Insert: {
                    "campaign_id": string,"character_id": string,"created_at"?: string,"created_by"?: string,"event": NonNullable<Json>,"from_character_id"?: string | null,"from_name": string,"id"?: string
                  }
                  Update: {
                    "campaign_id"?: string,"character_id"?: string,"created_at"?: string,"created_by"?: string,"event"?: NonNullable<Json>,"from_character_id"?: string | null,"from_name"?: string,"id"?: string
                  }
                  Relationships: [
                    {
      foreignKeyName: "character_hp_events_campaign_id_fkey"
      columns: ["campaign_id"]
isOneToOne: false
      referencedRelation: "campaigns"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "character_hp_events_character_id_fkey"
      columns: ["character_id"]
isOneToOne: false
      referencedRelation: "characters"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "character_hp_events_from_character_id_fkey"
      columns: ["from_character_id"]
isOneToOne: false
      referencedRelation: "characters"
      referencedColumns: ["id"]
    }
                  ]
                },"character_notes": {
                  Row: {
                    "body": string,"character_id": string,"owner_id": string,"updated_at": string
                  }
                  ComputedFields: never
                  Insert: {
                    "body"?: string,"character_id": string,"owner_id"?: string,"updated_at"?: string
                  }
                  Update: {
                    "body"?: string,"character_id"?: string,"owner_id"?: string,"updated_at"?: string
                  }
                  Relationships: [
                    {
      foreignKeyName: "character_notes_character_id_fkey"
      columns: ["character_id"]
isOneToOne: true
      referencedRelation: "characters"
      referencedColumns: ["id"]
    }
                  ]
                },"characters": {
                  Row: {
                    "archived_at": string | null,"campaign_id": string,"created_at": string,"data": NonNullable<Json>,"id": string,"name": string,"owner_id": string,"updated_at": string
                  }
                  ComputedFields: never
                  Insert: {
                    "archived_at"?: string | null,"campaign_id": string,"created_at"?: string,"data"?: NonNullable<Json>,"id"?: string,"name"?: string,"owner_id"?: string,"updated_at"?: string
                  }
                  Update: {
                    "archived_at"?: string | null,"campaign_id"?: string,"created_at"?: string,"data"?: NonNullable<Json>,"id"?: string,"name"?: string,"owner_id"?: string,"updated_at"?: string
                  }
                  Relationships: [
                    {
      foreignKeyName: "characters_campaign_id_owner_id_fkey"
      columns: ["campaign_id","owner_id"]
isOneToOne: false
      referencedRelation: "campaign_members"
      referencedColumns: ["campaign_id","user_id"]
    }
                  ]
                },"combat_events": {
                  Row: {
                    "campaign_id": string,"created_at": string,"created_by": string,"encounter_id": string,"event": NonNullable<Json>,"from_character_id": string | null,"from_name": string,"id": string,"target": string
                  }
                  ComputedFields: never
                  Insert: {
                    "campaign_id": string,"created_at"?: string,"created_by"?: string,"encounter_id": string,"event": NonNullable<Json>,"from_character_id"?: string | null,"from_name": string,"id"?: string,"target": string
                  }
                  Update: {
                    "campaign_id"?: string,"created_at"?: string,"created_by"?: string,"encounter_id"?: string,"event"?: NonNullable<Json>,"from_character_id"?: string | null,"from_name"?: string,"id"?: string,"target"?: string
                  }
                  Relationships: [
                    {
      foreignKeyName: "combat_events_campaign_id_fkey"
      columns: ["campaign_id"]
isOneToOne: false
      referencedRelation: "campaigns"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "combat_events_encounter_id_fkey"
      columns: ["encounter_id"]
isOneToOne: false
      referencedRelation: "encounters"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "combat_events_from_character_id_fkey"
      columns: ["from_character_id"]
isOneToOne: false
      referencedRelation: "characters"
      referencedColumns: ["id"]
    }
                  ]
                },"content": {
                  Row: {
                    "book": string,"collection": string,"data": NonNullable<Json>,"id": string
                  }
                  ComputedFields: never
                  Insert: {
                    "book": string,"collection": string,"data": NonNullable<Json>,"id": string
                  }
                  Update: {
                    "book"?: string,"collection"?: string,"data"?: NonNullable<Json>,"id"?: string
                  }
                  Relationships: [
                    
                  ]
                },"encounters": {
                  Row: {
                    "campaign_id": string,"created_at": string,"created_by": string,"data": NonNullable<Json>,"id": string,"name": string,"updated_at": string
                  }
                  ComputedFields: never
                  Insert: {
                    "campaign_id": string,"created_at"?: string,"created_by"?: string,"data": NonNullable<Json>,"id"?: string,"name": string,"updated_at"?: string
                  }
                  Update: {
                    "campaign_id"?: string,"created_at"?: string,"created_by"?: string,"data"?: NonNullable<Json>,"id"?: string,"name"?: string,"updated_at"?: string
                  }
                  Relationships: [
                    {
      foreignKeyName: "encounters_campaign_id_fkey"
      columns: ["campaign_id"]
isOneToOne: false
      referencedRelation: "campaigns"
      referencedColumns: ["id"]
    }
                  ]
                },"homebrew_items": {
                  Row: {
                    "campaign_id": string,"created_at": string,"created_by": string,"data": NonNullable<Json>,"id": string,"updated_at": string
                  }
                  ComputedFields: never
                  Insert: {
                    "campaign_id": string,"created_at"?: string,"created_by"?: string,"data": NonNullable<Json>,"id": string,"updated_at"?: string
                  }
                  Update: {
                    "campaign_id"?: string,"created_at"?: string,"created_by"?: string,"data"?: NonNullable<Json>,"id"?: string,"updated_at"?: string
                  }
                  Relationships: [
                    {
      foreignKeyName: "homebrew_items_campaign_id_fkey"
      columns: ["campaign_id"]
isOneToOne: false
      referencedRelation: "campaigns"
      referencedColumns: ["id"]
    }
                  ]
                },"license_codes": {
                  Row: {
                    "campaign_id": string,"code": string,"created_at": string,"expires_at": string,"note": string | null,"redeemed_at": string | null,"redeemed_by": string | null,"revoked_at": string | null
                  }
                  ComputedFields: never
                  Insert: {
                    "campaign_id": string,"code"?: string,"created_at"?: string,"expires_at"?: string,"note"?: string | null,"redeemed_at"?: string | null,"redeemed_by"?: string | null,"revoked_at"?: string | null
                  }
                  Update: {
                    "campaign_id"?: string,"code"?: string,"created_at"?: string,"expires_at"?: string,"note"?: string | null,"redeemed_at"?: string | null,"redeemed_by"?: string | null,"revoked_at"?: string | null
                  }
                  Relationships: [
                    {
      foreignKeyName: "license_codes_campaign_id_fkey"
      columns: ["campaign_id"]
isOneToOne: false
      referencedRelation: "campaigns"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "license_codes_redeemed_by_fkey"
      columns: ["redeemed_by"]
isOneToOne: false
      referencedRelation: "profiles"
      referencedColumns: ["id"]
    }
                  ]
                },"profiles": {
                  Row: {
                    "created_at": string,"display_name": string,"id": string,"is_admin": boolean
                  }
                  ComputedFields: never
                  Insert: {
                    "created_at"?: string,"display_name"?: string,"id": string,"is_admin"?: boolean
                  }
                  Update: {
                    "created_at"?: string,"display_name"?: string,"id"?: string,"is_admin"?: boolean
                  }
                  Relationships: [
                    
                  ]
                }
          }
          Views: {
            [_ in never]: never
          }
          Functions: {
            "apply_character_play":
{ Args: { "p_character": string; "p_expected": string; "p_play": Json }; Returns: boolean
                           },
"campaign_enemies":
{ Args: { "p_campaign": string }; Returns: {
              "down": boolean,"effects": Json,"encounter_id": string,"encounter_name": string,"name": string,"uid": string
            }[]
                           },
"campaign_party":
{ Args: { "p_campaign": string }; Returns: {
              "id": string,"name": string,"owner_id": string
            }[]
                           },
"redeem_license":
{ Args: { "p_code": string }; Returns: string
                           }
          }
          Enums: {
            "campaign_role": "dm"|"player"
          }
          CompositeTypes: {
            [_ in never]: never
          }
        }
}

type DatabaseWithoutInternals = Omit<Database, '__InternalSupabase'>

type DefaultSchema = DatabaseWithoutInternals[Extract<keyof Database, "public">]

export type Tables<
  DefaultSchemaTableNameOrOptions extends
    | keyof (DefaultSchema["Tables"] & DefaultSchema["Views"])
    | { schema: keyof DatabaseWithoutInternals },
  TableName extends DefaultSchemaTableNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals
  }
    ? keyof (DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"] &
        DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Views"])
    : never = never
> = DefaultSchemaTableNameOrOptions extends { schema: keyof DatabaseWithoutInternals }
  ? (DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"] &
      DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Views"])[TableName] extends {
      Row: infer R
    }
    ? R
    : never
  : DefaultSchemaTableNameOrOptions extends keyof (DefaultSchema["Tables"] & DefaultSchema["Views"])
  ? (DefaultSchema["Tables"] & DefaultSchema["Views"])[DefaultSchemaTableNameOrOptions] extends {
      Row: infer R
    }
    ? R
    : never
  : never

export type TablesInsert<
  DefaultSchemaTableNameOrOptions extends
    | keyof DefaultSchema["Tables"]
    | { schema: keyof DatabaseWithoutInternals },
  TableName extends DefaultSchemaTableNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals
  }
    ? keyof DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"]
    : never = never
> = DefaultSchemaTableNameOrOptions extends { schema: keyof DatabaseWithoutInternals }
  ? DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"][TableName] extends {
      Insert: infer I
    }
    ? I
    : never
  : DefaultSchemaTableNameOrOptions extends keyof DefaultSchema["Tables"]
  ? DefaultSchema["Tables"][DefaultSchemaTableNameOrOptions] extends {
      Insert: infer I
    }
    ? I
    : never
  : never

export type TablesUpdate<
  DefaultSchemaTableNameOrOptions extends
    | keyof DefaultSchema["Tables"]
    | { schema: keyof DatabaseWithoutInternals },
  TableName extends DefaultSchemaTableNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals
  }
    ? keyof DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"]
    : never = never
> = DefaultSchemaTableNameOrOptions extends { schema: keyof DatabaseWithoutInternals }
  ? DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"][TableName] extends {
      Update: infer U
    }
    ? U
    : never
  : DefaultSchemaTableNameOrOptions extends keyof DefaultSchema["Tables"]
  ? DefaultSchema["Tables"][DefaultSchemaTableNameOrOptions] extends {
      Update: infer U
    }
    ? U
    : never
  : never

export type Enums<
  DefaultSchemaEnumNameOrOptions extends
    | keyof DefaultSchema["Enums"]
    | { schema: keyof DatabaseWithoutInternals },
  EnumName extends DefaultSchemaEnumNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals
  }
    ? keyof DatabaseWithoutInternals[DefaultSchemaEnumNameOrOptions["schema"]]["Enums"]
    : never = never
> = DefaultSchemaEnumNameOrOptions extends { schema: keyof DatabaseWithoutInternals }
  ? DatabaseWithoutInternals[DefaultSchemaEnumNameOrOptions["schema"]]["Enums"][EnumName]
  : DefaultSchemaEnumNameOrOptions extends keyof DefaultSchema["Enums"]
  ? DefaultSchema["Enums"][DefaultSchemaEnumNameOrOptions]
  : never

export type CompositeTypes<
  PublicCompositeTypeNameOrOptions extends
    | keyof DefaultSchema["CompositeTypes"]
    | { schema: keyof DatabaseWithoutInternals },
  CompositeTypeName extends PublicCompositeTypeNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals
  }
    ? keyof DatabaseWithoutInternals[PublicCompositeTypeNameOrOptions["schema"]]["CompositeTypes"]
    : never = never
> = PublicCompositeTypeNameOrOptions extends { schema: keyof DatabaseWithoutInternals }
  ? DatabaseWithoutInternals[PublicCompositeTypeNameOrOptions["schema"]]["CompositeTypes"][CompositeTypeName]
  : PublicCompositeTypeNameOrOptions extends keyof DefaultSchema["CompositeTypes"]
  ? DefaultSchema["CompositeTypes"][PublicCompositeTypeNameOrOptions]
  : never

export const Constants = {
  "public": {
          Enums: {
            "campaign_role": ["dm", "player"]
          }
        }
} as const
